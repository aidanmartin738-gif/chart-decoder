/*
  Chart Decoder data file.
  To add an airport: copy one entry in CHARTS, change the fields, and keep
  every number exactly as printed on the current official chart.
  status: "ready" shows the breakdown; "pending" shows a placeholder tab.
  sample: true labels the tab as a sample; image: the chart picture shown in the
  corner viewer and sent along with questions (keep it the same edition).
*/
window.CHARTS = [
  {
    id: "KHHR",
    status: "ready", sample: true,
    image: "charts/khhr-loc25.jpg",
    chartType: "Instrument Approach", authority: "FAA",
    title: "LOC RWY 25", airport: "Jack Northrop Fld/Hawthorne Muni, Hawthorne CA", ident: "KHHR",
    edition: "Amdt 12C 27JAN22 · SW-3", validFrom: "2024-02-22", validTo: "2024-03-21",
    tldr: "A localizer-only approach into Hawthorne, right under LAX's arrival stream. From POWUP you basically ride the localizer west, step down twice, and you've got a short 3.4 NM final with an MDA of 580 ft. The big catch: you need the localizer AND LAX DME, or there's no approach.",
    keyFacts: [
      { label: "LOC", value: "I-HHR 109.1" }, { label: "Final course", value: "253°" },
      { label: "DME source", value: "LAX 113.6" }, { label: "FAF", value: "ZANIR 1500" },
      { label: "MDA (S-25)", value: "580 ft" }, { label: "Runway", value: "4193 ft" },
      { label: "TDZE", value: "63" }, { label: "Descent angle", value: "3.10° / TCH 45" }
    ],
    segments: [
      { title: "Comms", kind: "comms", plain: "Grab ATIS first, then SoCal will vector you or clear you via POWUP. The tower is part-time, so when it's closed, 121.1 becomes the CTAF and you're announcing yourself.",
        items: [{ label: "ATIS", value: "118.4" }, { label: "SoCal Approach", value: "124.9 / 269.0" }, { label: "Hawthorne Tower", value: "121.1 (CTAF) / 257.8", note: "Part-time tower" }, { label: "Ground", value: "125.1" }] },
      { title: "Route from POWUP", kind: "route", plain: "POWUP is out east at LAX 29 DME. Fly 253° for 10.9 NM to WELLZ at 2700. Since the DME comes from LAX, which is past the runway, the numbers count DOWN as you go.",
        items: [{ label: "POWUP (IAF)", value: "LAX 29 · 2700", note: "253° for 10.9 NM" }, { label: "WELLZ (IF)", value: "LAX 18 · 2700", note: "Also SLI 9.1 DME" }, { label: "HASHY", value: "LAX 11.8 · 1500", note: "6.3 NM from WELLZ" }, { label: "ZANIR (FAF)", value: "LAX 9.4 · 1500", note: "2.4 NM from HASHY" }] },
      { title: "Final & minimums", kind: "minimums", plain: "From ZANIR it's 3.4 NM to the MAP at WARVA (LAX 6), then just 0.8 NM to the threshold. On the 3.10° path that's about 330 ft per mile, around 500 fpm at 90 kt.",
        items: [{ label: "Straight-in A/B", value: "580-1 (HAT 517)" }, { label: "Straight-in C/D", value: "580-1⅜ (HAT 517)" }, { label: "Circling A/B", value: "620-1 (HAA 554)" }, { label: "Circling C", value: "780-2" }, { label: "Circling D", value: "780-2¼" }, { label: "FAF→MAP @90 kt", value: "2:16" }] },
      { title: "Missed approach", kind: "missed", plain: "Climb and turn left to 3000 on a 210° heading, catch the LAX 170 radial out to LIMBO (LAX 10.4), and hold there. If SMO is easier for you, LIMBO is also SMO R-164 at 15 DME.",
        items: [{ label: "Initial", value: "Climbing L turn, hdg 210°, 3000" }, { label: "Then", value: "LAX R-170 to LIMBO" }, { label: "Hold", value: "LIMBO · inbound 071° · 3000" }] },
      { title: "Lights & runway", kind: "lighting", plain: "A short runway with omnidirectional approach lights (ODALS) and REILs. The PAPI/VASI is set steeper than the approach path (3.50° vs 3.10°), so don't be surprised when it shows you a bit low.",
        items: [{ label: "Lighting", value: "ODALS · REIL 25 · MIRL 7-25" }, { label: "VGSI", value: "3.50° / TCH 26", note: "Not coincident with descent angle" }] }
    ],
    decisionPoints: [
      { name: "Gate at ZANIR (FAF)", where: "LAX 9.4 DME · 1500", what: "Localizer and LAX DME both alive, stable, and configured. If any of that is missing, don't start down." },
      { name: "VDP (computed, not published)", where: "≈ LAX 6.6 DME · 1.4 NM from the threshold", what: "Be at 580 here. No runway in sight means a normal landing is unlikely, so plan the missed. Math: (580 − 63 − 45) ÷ 329 ft/NM ≈ 1.4 NM." },
      { name: "MAP at WARVA", where: "LAX 6.0 DME", what: "Hard limit. Without the required visual references, go missed right away." }
    ],
    fmsSequence: [
      { fix: "POWUP", role: "IAF", constraint: "2700" }, { fix: "WELLZ", role: "IF", constraint: "2700" },
      { fix: "HASHY", role: "Stepdown", constraint: "1500" }, { fix: "ZANIR", role: "FAF", constraint: "1500" },
      { fix: "WARVA", role: "MAP", constraint: "MDA 580" }, { fix: "RW25", role: "Threshold", constraint: "TDZE 63" },
      { fix: "LIMBO", role: "Missed hold", constraint: "3000" }
    ],
    gotchas: [
      "You need the localizer and LAX DME received at the same time. Lose either one and the approach is off.",
      "The localizer is unusable from the MAP inbound.",
      "No circling north of Rwy 7-25, and no circling to Rwy 7 at night.",
      "No local altimeter setting? Use LAX's.",
      "Simultaneous approaches with LAX 24/25 are authorized, so expect tight vectors and parallel traffic.",
      "The inop table doesn't apply. Lights out doesn't raise your mins."
    ],
    unreadable: []
  }
];
