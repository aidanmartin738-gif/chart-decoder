// Chart Decoder API: receives an uploaded chart (PDF or images), asks Claude to
// break it down, and returns JSON. Holds the Anthropic API key server-side and
// enforces per-visitor and site-wide daily limits so the bill stays bounded.
import http from "node:http";
import crypto from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";

const PORT = Number(process.env.PORT || 8080);
const MODEL = "claude-opus-5-5";
const LIMITS = {
  decodesPerIp: Number(process.env.DAILY_DECODES_PER_IP || 5),
  asksPerIp: Number(process.env.DAILY_ASKS_PER_IP || 20),
  decodesTotal: Number(process.env.DAILY_DECODES_TOTAL || 100),
};
const MAX_BODY = 25 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
// Other sites allowed to call this API from the browser (the Chart Decoder page is also served inside the IFR Plate Trainer site).
const ALLOWED_ORIGINS = new Set(String(process.env.ALLOWED_ORIGINS || "https://ifr-plate-trainer-xyeij.ondigitalocean.app").split(",").map(s => s.trim()).filter(Boolean));

const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;

/* ---------------- daily limits (in memory, reset at UTC midnight) ---------------- */
let day = "";
let totalDecodes = 0;
const perIp = new Map();
function rollDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; totalDecodes = 0; perIp.clear(); }
}
function usage(ip) {
  rollDay();
  if (!perIp.has(ip)) perIp.set(ip, { decodes: 0, asks: 0 });
  return perIp.get(ip);
}

/* ---------------- result cache: same file + same plan = same answer ---------------- */
const cache = new Map();
function cacheGet(k) { const v = cache.get(k); if (v) { cache.delete(k); cache.set(k, v); } return v; }
function cacheSet(k, v) { cache.set(k, v); if (cache.size > 100) cache.delete(cache.keys().next().value); }

/* ---------------- helpers ---------------- */
function clientIp(req) {
  return String(req.headers["do-connecting-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown")
    .split(",")[0].trim();
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error("File too large. Keep uploads under about 15 MB."), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(Object.assign(new Error("Bad request body."), { status: 400 })); } });
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
}

// Long Claude calls can outlast proxy time-to-first-byte limits, so send headers
// now and a space every 15 s; leading whitespace is still valid JSON.
function startSlowJson(res) {
  res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "x-accel-buffering": "no" });
  res.write(" ");
  const t = setInterval(() => res.write(" "), 15000);
  return obj => { clearInterval(t); res.end(JSON.stringify(obj)); };
}

function validateFiles(files) {
  if (!Array.isArray(files) || files.length === 0) throw Object.assign(new Error("No chart was attached."), { status: 400 });
  const pdfs = files.filter(f => f && f.mediaType === "application/pdf");
  const imgs = files.filter(f => f && IMAGE_TYPES.has(f.mediaType));
  if (pdfs.length + imgs.length !== files.length) throw Object.assign(new Error("Only PDF, PNG, JPEG, WebP or GIF files are supported."), { status: 400 });
  if (pdfs.length > 1 || (pdfs.length && imgs.length) || imgs.length > 5) throw Object.assign(new Error("Send one PDF, or up to 5 images."), { status: 400 });
  for (const f of files) {
    if (typeof f.data !== "string" || !/^[A-Za-z0-9+/=]+$/.test(f.data)) throw Object.assign(new Error("A file couldn't be read."), { status: 400 });
    if (IMAGE_TYPES.has(f.mediaType) && f.data.length > 5 * 1024 * 1024) throw Object.assign(new Error("An image is too large. Try a smaller screenshot."), { status: 413 });
  }
  return files.map(f => ({ mediaType: f.mediaType, data: f.data, label: String(f.label || "").slice(0, 80) }));
}

function fileBlocks(files) {
  return files.map(f => f.mediaType === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data } }
    : { type: "image", source: { type: "base64", media_type: f.mediaType, data: f.data } });
}

function extractJson(text) {
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fence ? fence[1] : text;
  const a = body.indexOf("{"), b = body.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(body.slice(a, b + 1)); } catch { return null; }
}

async function askClaude({ system, content, effort }) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort },
    system,
    messages: [{ role: "user", content }],
  });
  if (response.stop_reason === "refusal") throw Object.assign(new Error("Claude declined to read this file. Try a different chart."), { status: 422 });
  const text = response.content.filter(b => b.type === "text").map(b => b.text).join("");
  if (response.stop_reason === "max_tokens") throw Object.assign(new Error("The breakdown ran too long. Try a single page."), { status: 422 });
  return text;
}

function apiErrorMessage(err) {
  if (err instanceof Anthropic.RateLimitError) return "The decoder is busy right now. Try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError) return "The decoder isn't set up correctly (API key). The site owner needs to fix this.";
  if (err instanceof Anthropic.BadRequestError) return "That file couldn't be processed. Try a clearer PDF or screenshot.";
  if (err instanceof Anthropic.APIError) return "The AI service had a problem. Try again shortly.";
  return err && err.status ? err.message : "Something went wrong. Try again.";
}

/* ---------------- prompts ---------------- */
const DECODE_SYSTEM = `You are a seasoned flight instructor decoding an aeronautical chart for a pilot. You explain things casually and clearly, like a friendly CFI talking to a student, but you are exact with every number.

Rules:
- Identify the chart type and authority (FAA, or EASA/ICAO AIP style such as an IAC, SID, STAR, ADC or VAC, or a sectional/VFR or enroute chart).
- Break it into the segments a pilot actually briefs, in briefing order. Instrument approach: comms, nav setup, the route from each IAF (focus on the transition the pilot named, if any), descent profile and stepdowns, minimums, missed approach, lighting/runway. SID/STAR: comms, initial climb or top of descent, route by transition, altitude and speed restrictions, lost comms. Airport diagram: runways, taxiways, hot spots, frequencies, notes. VFR chart: airspace, frequencies, obstacles, reporting points.
- Copy every number EXACTLY as printed (frequencies, courses, altitudes, distances, DME, minimums, dates). Never guess or invent. Anything unclear goes in "unreadable".
- "plain" and "tldr" are casual: short sentences that say what it means and why it matters. Keep real terms but explain them briefly.
- Instrument approaches only: fill "decisionPoints" in flight order (FAF gate; then the VDP, saying whether it is published or computed and showing the math if computed; then the MAP or DA as the last, hard limit) and "fmsSequence" (fixes in order including the missed-approach hold fix). Otherwise use [].
- "gotchas": the notes and traps that actually catch pilots on this chart.
- If the file is not an aeronautical chart, say so in "tldr" and return empty arrays.

Reply with only this JSON and nothing else:
{"chartType":string,"authority":"FAA"|"EASA"|"Other","title":string,"airport":string,"ident":string,"edition":string,"validFrom":string|null,"validTo":string|null,"tldr":string,"keyFacts":[{"label":string,"value":string}],"segments":[{"title":string,"kind":"comms"|"nav"|"route"|"profile"|"minimums"|"missed"|"lighting"|"runway"|"airspace"|"restrictions"|"notes"|"other","plain":string,"items":[{"label":string,"value":string,"note":string}]}],"decisionPoints":[{"name":string,"where":string,"what":string}],"fmsSequence":[{"fix":string,"role":string,"constraint":string}],"gotchas":[string],"unreadable":[string]}
Dates as YYYY-MM-DD when printed, otherwise null. At most 8 keyFacts and 3-9 segments.`;

const ASK_SYSTEM = `You are a friendly flight instructor answering a pilot's question about the attached aeronautical chart. Answer casually and briefly (under 150 words). Quote numbers exactly as printed, and say so plainly if the chart doesn't show the answer. Remind them it's not for navigation only if the question is about flying it for real.`;

/* ---------------- handlers ---------------- */
async function handleDecode(req, res, ip) {
  const body = await readJson(req);
  const files = validateFiles(body.files);
  const context = String(body.context || "").slice(0, 1000);
  const key = crypto.createHash("sha256").update(JSON.stringify([files.map(f => f.data), context])).digest("hex");
  const hit = cacheGet(key);
  if (hit) return sendJson(res, 200, { breakdown: hit, cached: true });

  const u = usage(ip);
  if (u.decodes >= LIMITS.decodesPerIp) return sendJson(res, 429, { error: `You've used today's ${LIMITS.decodesPerIp} decodes. Come back tomorrow.` });
  if (totalDecodes >= LIMITS.decodesTotal) return sendJson(res, 429, { error: "The site has hit its daily decode limit. Try again tomorrow." });
  u.decodes++; totalDecodes++;

  const finish = startSlowJson(res);
  try {
    const today = new Date().toISOString().slice(0, 10);
    const labels = files.map((f, i) => `#${i + 1} ${f.label || f.mediaType}`).join("; ");
    const text = `Today's date is ${today}. Attached: ${labels}.${files.length > 1 ? " Zoomed views overlap slightly; use them to read small print." : ""}${context ? `\nPilot's situation / plan: ${context}` : ""}\nDecode this chart.`;
    const out = await askClaude({ system: DECODE_SYSTEM, content: [...fileBlocks(files), { type: "text", text }], effort: "high" });
    const breakdown = extractJson(out);
    if (!breakdown || !Array.isArray(breakdown.segments)) { u.decodes--; totalDecodes--; return finish({ error: "The answer came back garbled. Try again." }); }
    cacheSet(key, breakdown);
    finish({ breakdown, remaining: Math.max(0, LIMITS.decodesPerIp - u.decodes) });
  } catch (err) {
    // Don't charge the visitor for failures on our side (busy, outages, config).
    if (!(err instanceof Anthropic.BadRequestError)) { u.decodes--; totalDecodes--; }
    console.error("decode failed:", err && err.message);
    finish({ error: apiErrorMessage(err) });
  }
}

async function handleAsk(req, res, ip) {
  const body = await readJson(req);
  const files = validateFiles(body.files);
  const question = String(body.question || "").trim().slice(0, 500);
  if (!question) return sendJson(res, 400, { error: "Type a question first." });
  const u = usage(ip);
  if (u.asks >= LIMITS.asksPerIp) return sendJson(res, 429, { error: `You've used today's ${LIMITS.asksPerIp} questions. Come back tomorrow.` });
  u.asks++;

  const finish = startSlowJson(res);
  try {
    const breakdown = JSON.stringify(body.breakdown || {}).slice(0, 30000);
    const text = `Your earlier breakdown of this chart (JSON): ${breakdown}\n\nPilot's question: ${question}`;
    const answer = await askClaude({ system: ASK_SYSTEM, content: [...fileBlocks(files), { type: "text", text }], effort: "medium" });
    finish({ answer });
  } catch (err) {
    console.error("ask failed:", err && err.message);
    finish({ error: apiErrorMessage(err) });
  }
}

const server = http.createServer(async (req, res) => {
  const origin = String(req.headers.origin || "");
  if (ALLOWED_ORIGINS.has(origin)) { res.setHeader("access-control-allow-origin", origin); res.setHeader("vary", "origin"); }
  if (req.method === "OPTIONS") {
    if (ALLOWED_ORIGINS.has(origin)) { res.setHeader("access-control-allow-methods", "GET, POST"); res.setHeader("access-control-allow-headers", "content-type"); res.setHeader("access-control-max-age", "86400"); }
    res.writeHead(204); return res.end();
  }
  const path = (req.url || "/").split("?")[0].replace(/^\/api(?=\/|$)/, "") || "/";
  try {
    if (req.method === "GET" && (path === "/" || path === "/health")) {
      return sendJson(res, 200, { ok: true, configured: !!client, limits: LIMITS });
    }
    if (req.method !== "POST" || (path !== "/decode" && path !== "/ask")) return sendJson(res, 404, { error: "Not found." });
    if (!client) return sendJson(res, 503, { error: "Decoding isn't switched on yet. The site owner needs to add an API key." });
    const ip = clientIp(req);
    if (path === "/decode") return await handleDecode(req, res, ip);
    return await handleAsk(req, res, ip);
  } catch (err) {
    if (!res.headersSent) sendJson(res, err.status || 500, { error: err.status ? err.message : "Something went wrong. Try again." });
    else res.end();
  }
});
server.requestTimeout = 0;
server.listen(PORT, () => console.log(`chart-decoder api on :${PORT}, configured=${!!client}`));
