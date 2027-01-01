// Development scenarios, edition 1. All names, citations and quotations are invented.
// Row format: title, year, description, tags, optional alias and citation.
// a-h are in scope. i-l are known unrelated controls, despite surface similarities.
export const cases = [
  {
    id: "canal", title: "The East Cut closure",
    question: "Did a broken gate close the East Cut, or had the water already fallen too far?",
    records: [
      ["East Cut closes to barges", 1887, "The harbour office refused passage on 17 June at lock nine.", "canal passage"],
      ["East Cut gate failure", 1887, "The superintendent blamed a split heel post at lock nine.", "canal repairs", "Gate IX", "Works return EC-17"],
      ["Low water at Birch Reach", 1887, "The pilot attributed the stoppage to lost draught above the sill.", "navigation water"],
      ["Heel post replacement voucher", 1887, "A carpenter billed for oak and straps three days after passage resumed.", "repairs", "Gate IX", "Works return EC-17"],
      ["Soundings at the upper pound", 1887, "Seven inches at first light. The carrier required twelve.", "water survey"],
      ["Night watch book", 1887, "At dawn the chain was raised. The first refusal followed at six.", "watch passage"],
      ["Pilot's loose leaf", null, "Birch Reach. Three grounded barges before the chain went up.", "navigation", "Upper pound"],
      ["Locksmith's daybook", 1888, "The old hinge held through June. The later repair was routine.", "repairs maintenance"],
      ["East Cut gate failure", 1887, "A livestock pen broke at the East Cut fair, miles inland.", "repairs fair"],
      ["Gate IX", 1887, "A theatre usher marks the ninth entrance on opening night.", "gate passage"],
      ["Birch Reach water survey", 1987, "A school group measured a pond at a different Birch Reach.", "navigation water"],
      ["Works return EC-17", 1887, "East County billed the library for replacement straps.", "repairs", "", "Works return EC-17"],
    ],
    accounts: [
      ["Superintendent's return", "The heel gave way before the first refusal. Depth remained sufficient."],
      ["Pilot's sworn account", "We were aground before sunrise. The leaves still swung freely."],
    ],
    leads: {
      bd: "The voucher dates the repair invoked by the superintendent.",
      bh: "The locksmith contradicts the failure account.",
      ce: "The measured clearance tests the pilot's explanation.",
      cg: "The loose leaf locates the grounding at Birch Reach.",
      fg: "The chain provides a shared time marker for the two accounts.",
      dh: "The two tradespeople describe the same repair differently.",
      ae: "Compare the closing day with the depth required for passage.",
      bc: "The accounts disagree about whether depth was adequate.",
    },
  },
  {
    id: "observatory", title: "The violet band",
    question: "Was plate 41 recording a transient sky feature or light leaking into the instrument?",
    records: [
      ["Violet band on plate 41", 1926, "A broad arc crosses the northern exposure from Moor Hill.", "optics night"],
      ["Moor Hill auroral reading", 1926, "The observer identified the arc as a curtain above the ridge.", "sky night"],
      ["Cassette seal inspection", 1926, "The technician traced the band to a worn felt strip on holder C.", "optics cassette"],
      ["North ridge field sketch", 1926, "Two hikers drew a luminous curtain at midnight facing the summit.", "sky field"],
      ["Blank exposure in holder C", 1926, "A capped lens produced a violet band on the fresh emulsion.", "cassette optics", "Dark frame 41B"],
      ["Exposure register", 1926, "Plate 41 was loaded at eleven and developed before dawn.", "night plates", "MH-41"],
      ["Maintenance slip 6", null, "Fresh felt fitted. A second unlit trial showed no mark.", "workshop service"],
      ["Hiker's clock correction", 1927, "The sketchbook used coastal time, one hour ahead of station time.", "field timing"],
      ["Violet band on plate 41", 1926, "A ceramics catalogue describes the painted rim of a dinner plate.", "plates violet"],
      ["Moor Hill auroral reading", 1926, "A recital of a poem named for the sky at a coastal theatre.", "sky night"],
      ["Cassette seal inspection", 1996, "A municipal sound archive checked magnetic tape cases.", "cassette service"],
      ["North ridge field sketch", 1926, "A mining survey shows a seam of violet slate on another ridge.", "field survey"],
    ],
    accounts: [
      ["Observer's circular", "The curtain moved above the ridge. No flaw was visible in the holder."],
      ["Bench notebook", "The mark recurred with the lens capped and vanished when I replaced the felt."],
    ],
    leads: {
      bd: "A separate visual witness could corroborate an atmospheric event.",
      cf: "Check which plate was loaded during the reported seal failure.",
      ce: "The capped exposure tests the proposed light leak.",
      eg: "The before and after tests isolate the seal replacement.",
      dh: "The correction changes when the hikers saw the curtain.",
      fh: "Convert the sketch time before comparing it with the register.",
      ae: "The blank control reproduces the observed feature.",
      bc: "The observer and technician disagree on the holder condition.",
    },
  },
  {
    id: "printing", title: "Two editions of The Orchard",
    question: "Was the inland edition copied from the coast, or did both printers use a lost proof?",
    records: [
      ["Inland edition of The Orchard", 1842, "The fourth stanza repeats an unusual broken line.", "verse printing"],
      ["Coastal imprint of The Orchard", 1842, "A bookseller claimed this was the copy sent upriver.", "printing coastal"],
      ["Proof packet from Elm Court", 1841, "The compositor recalled sending twin sheets before either edition.", "proof printing"],
      ["Packet boat freight book", 1842, "One parcel of coastal verse sailed upriver on 9 May.", "coastal shipping"],
      ["Elm Court wrapper", null, "Two addresses in one hand. A torn corner bears the mark P7.", "proof mail", "Parcel seven"],
      ["Inland forme locked", 1842, "The shop ledger dates the last correction to 3 May.", "press ledger"],
      ["Line break on fragment P7", null, "The orphaned final word appears beneath a reversed ornament.", "verse fragment"],
      ["Errata leaf from the coast", 1842, "The line was reset after the first twenty copies.", "coastal verse"],
      ["The Orchard", 1842, "A seed merchant issued a price sheet for fruit trees.", "printing orchard"],
      ["Elm Court wrapper", 1841, "A tobacco label from a shop in another county.", "proof mail"],
      ["Inland edition of The Orchard", 1942, "A school newsletter with the same name covers apple picking.", "verse printing"],
      ["Packet boat freight book", 1842, "Downstream cargo consisted of orchard tools, not books.", "shipping orchard"],
    ],
    accounts: [
      ["Bookseller's deposition", "I sent the first coastal copy upriver before the inland forme was set."],
      ["Compositor's letter", "Neither shop saw the other edition. Both had my sheets before winter."],
    ],
    leads: {
      bd: "Test the bookseller's asserted route against the sailing date.",
      df: "The documented sailing follows the inland deadline.",
      ce: "The wrapper could identify both recipients of the proof.",
      eg: "The torn mark may join the wrapper to the surviving fragment.",
      ag: "Compare the misplaced word with the inland line break.",
      ah: "The errata distinguish early coastal copies from later ones.",
      bh: "The correction narrows which coastal copies were possible models.",
      bc: "The source accounts propose incompatible transmission routes.",
    },
  },
  {
    id: "rail", title: "Eleven minutes at Alder Junction",
    question: "Did a relay fail, or was train 28 held for a late connecting coach?",
    records: [
      ["Train 28 held at Alder Junction", 1958, "The northbound departure lost eleven minutes on Monday.", "rail timetable"],
      ["Relay R14 failure report", 1958, "The signal office attributed the delay to a sticking contact.", "rail signal", "Alder R14"],
      ["Dispatcher's hold instruction", 1958, "A pencil note directs the crew to await coach six from the ferry.", "transfer rail"],
      ["Bench test of Alder R14", 1958, "The contact released cleanly in thirty consecutive trials.", "signal testing", "Relay R14"],
      ["Ferry coach waybill", 1958, "Six passengers reached the platform at twelve past eight.", "transfer ferry"],
      ["Platform clock log", 1958, "The guard recorded departure at thirteen past eight.", "rail timetable"],
      ["Cab recorder strip", null, "A clear aspect was visible for nine minutes before movement.", "instrument tape"],
      ["Guard's pocket diary", 1958, "The last six travellers boarded together. Nobody touched the cabinet.", "passengers diary"],
      ["Relay R14 failure report", 1958, "A radio relay at a coastal transmitter lost power.", "signal rail", "R14"],
      ["Train 28 held at Alder Junction", 1958, "A model railway club reprinted its miniature operating schedule.", "rail timetable"],
      ["Ferry coach waybill", 1958, "A different carrier delivered furniture to a warehouse.", "transfer ferry"],
      ["Alder R14", 2008, "A parts dealer listed a bicycle frame under this stock number.", "testing parts"],
    ],
    accounts: [
      ["Signal office memorandum", "The train could not depart until the relay released at 08:13."],
      ["Dispatcher's statement", "I held the train for six passengers. The line was clear by 08:04."],
    ],
    leads: {
      bd: "The bench test bears on the claimed mechanical fault.",
      bg: "The clear aspect challenges the reported stop signal.",
      ce: "The waybill identifies the passengers named in the instruction.",
      eh: "The guard independently gives the same group size.",
      ef: "Arrival and departure times differ by only one minute.",
      fg: "The strip and clock together establish when the line cleared.",
      ch: "The diary gives a second account of waiting for passengers.",
      bc: "The two offices disagree about whether the signal was clear.",
    },
  },
];

export const protocol = {
  edition: 1, threshold: 0.35, budgets: [5, 12], sizes: [12, 513],
  purpose: "Synthetic development diagnostic. Labels and evaluation share an author. No independent holdout.",
  relevant: "Two records worth comparing for the stated question, even if one disputes the other.",
  negative: "Pairs within the 12 case records touching an unrelated control (i-l), except prior dismissals.",
  unknown: "Other pairs, including background material. Excluded from judged precision.",
  target: { recall: 0.70, precision: 0.75 },
};

const stamp = "2000-01-01T00:00:00.000Z";
const metadata = { syntheticFixture: true };
const letters = "abcdefghijkl";

export function node(id, [title, yearStart, description, tags, alias, citation], kind) {
  return {
    id, kind, title, description, yearStart, yearEnd: null, dateStart: null, dateEnd: null,
    temporalPrecision: yearStart === null ? "unknown" : "year", temporalCertainty: yearStart === null ? 0 : 1,
    aliases: alias ? [alias] : [], tags: tags.split(" "), metadata: citation ? { ...metadata, citation } : metadata,
    createdAt: stamp, updatedAt: stamp,
  };
}

// An unrelated municipal archive adds common terms, recurring series and retrieval competition.
// No label, question or relevance rationale is attached to any scored record.
export function background(index, seed, year) {
  const collections = ["School", "Harbour", "Market", "Library", "Parish", "Water", "Railway", "Court", "Theatre", "Postal"];
  const series = ["receipts", "payroll", "purchases", "leases", "maintenance", "returns", "notices", "inventory"];
  const ward = (index * 17 + seed) % 31;
  const office = collections[(index + seed) % collections.length];
  const book = series[(Math.floor(index / 10) + seed) % series.length];
  const serial = index + 1000;
  return node("box-" + serial, [
    office + " " + book + ", volume " + serial,
    index % 11 === 0 ? null : year - 25 + Math.floor(index / 10),
    "Ward " + ward + " municipal register. " + office + " committee, annual " + book + ".",
    "municipal ward-" + ward,
  ], "dataset");
}

export function researchCase(item, size, seed) {
  if (!protocol.sizes.includes(size)) throw new Error("Unsupported workload");
  const nodes = item.records.map((record, i) => node(letters[i], record,
    i === 0 && item.id !== "printing" ? "event" : "artifact"));
  const claims = item.accounts.map(([label, quote], i) => {
    const id = "account-" + (i + 1);
    const printing = item.id === "printing";
    const source = i ? "c" : "b";
    return {
      id, subjectId: printing ? "a" : source, objectId: printing ? source : "a",
      relation: printing ? "derived_from" : "associated_with", status: "disputed",
      provenance: "source_asserted", confidence: 0.5, summary: quote, metadata, createdAt: stamp,
      evidence: [{ id: "source-" + id, claimId: id, kind: "document", label, quote, confidence: 0.6,
        url: null, citation: "Fictional archive / " + item.title + " / " + label, sourceDate: null, metadata }],
    };
  });
  claims.push({
    id: "catalogue", subjectId: "f", objectId: "a", relation: "references", status: "supported",
    provenance: "user_asserted", confidence: 0.8, summary: "The register identifies the record under review.",
    evidence: [], createdAt: stamp, metadata,
  });
  const dismissed = [["j", "i"]];
  const timeline = (id, title, nodeIds, timelineIds) => ({
    id, title, nodeIds, timelineIds, queryTags: [], description: "Fictional research collection",
    featured: id === "collection", createdAt: stamp, updatedAt: stamp,
  });
  const timelines = [
    timeline("collection", item.title, [..."aijkl"], ["accounts", "traces"]),
    timeline("accounts", "Rival accounts", [..."abc"], []),
    timeline("traces", "Supporting and conflicting material", [..."defgh"], []),
  ];
  const negatives = [];
  for (let i = 0; i < letters.length; i++) {
    for (let j = Math.max(i + 1, 8); j < letters.length; j++) {
      const pair = [letters[i], letters[j]];
      if (pair.join("") !== "ij") negatives.push(pair);
    }
  }
  const positives = Object.entries(item.leads).map(([ids, rationale]) => ({ pair: [...ids], rationale }));
  if (size > 12) {
    const year = nodes[0].yearStart;
    for (let i = 0; i < size - 12; i++) nodes.push(background(i, seed, year));
    timelines.push(timeline("registers", "Municipal series", nodes.slice(12).map((n) => n.id), []));
  }
  if (seed % 2) nodes.reverse();
  const dataset = { schema: "nobodyworld.epoch", version: 1, exportedAt: stamp, title: item.title,
    description: "Fictional training archive. No real historical assertions.", nodes, claims, timelines };
  return { dataset, dismissed, labels: { question: item.question, positives, negatives } };
}
