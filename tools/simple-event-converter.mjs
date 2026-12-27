// Browser-safe, dependency-free adapter. This does not interpret or invent relationships.
// Its output is still passed through EPOCH's native import preview and validation.
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const slug = (value) => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64) || "entry";

export function normalizeEpochImport(value, titleHint = "Imported events") {
  if (isObject(value) && "schema" in value) {
    if (value.schema !== "nobodyworld.epoch") throw new Error("Unsupported dataset schema.");
    if (value.version !== 1 || !Array.isArray(value.nodes) || !Array.isArray(value.claims) || !Array.isArray(value.timelines)) {
      throw new Error("This is not a valid EPOCH v1 dataset.");
    }
    return value;
  }
  const document = isObject(value) ? value : {};
  const events = Array.isArray(value) ? value : document.events;
  if (!Array.isArray(events)) {
    throw new Error("Expected an EPOCH export, a JSON array of events, or an object with an events array.");
  }
  if (!events.length || events.length > 10000) {
    throw new Error("A simple events JSON file must contain 1–10,000 entries.");
  }
  const title = typeof document.title === "string" && document.title.trim() ? document.title.trim().slice(0, 240) : titleHint;
  const description = typeof document.description === "string" ? document.description.slice(0, 10000) : "Imported from a simple events JSON list. No relationships were inferred.";
  const timestamp = new Date().toISOString();
  const nodes = events.map((entry, index) => {
    if (!isObject(entry) || typeof entry.title !== "string" || !entry.title.trim() || entry.title.length > 240) {
      throw new Error(`Event ${index + 1} needs a nonempty title (up to 240 characters).`);
    }
    const year = entry.year === null || entry.year === undefined || entry.year === "" ? null : entry.year;
    if (year !== null && (!Number.isInteger(year) || year < -999999 || year > 999999)) {
      throw new Error(`Event ${index + 1} has an invalid year; use an integer or omit it.`);
    }
    if (entry.description !== undefined && typeof entry.description !== "string") {
      throw new Error(`Event ${index + 1} description must be text.`);
    }
    const rawTags = entry.tags === undefined ? [] : typeof entry.tags === "string" ? entry.tags.split(",") : entry.tags;
    if (!Array.isArray(rawTags) || rawTags.length > 50 || !rawTags.every((tag) => typeof tag === "string" && tag.length <= 120)) {
      throw new Error(`Event ${index + 1} tags must be short strings (at most 50).`);
    }
    return {
      id: `simple-event-${index + 1}-${slug(entry.title)}`,
      kind: "event",
      title: entry.title.trim(),
      description: typeof entry.description === "string" ? entry.description.slice(0, 10000) : "",
      yearStart: year,
      yearEnd: null,
      dateStart: null,
      dateEnd: null,
      temporalPrecision: year === null ? "unknown" : "year",
      temporalCertainty: year === null ? 0 : 1,
      aliases: [],
      tags: [...new Set(rawTags.map((tag) => tag.trim()).filter(Boolean))],
      metadata: { sourceFormat: "simple-events-v1" },
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  });
  return {
    schema: "nobodyworld.epoch",
    version: 1,
    title,
    description,
    exportedAt: timestamp,
    nodes,
    claims: [],
    timelines: [{
      id: `simple-events-${slug(title)}`,
      title,
      description,
      nodeIds: nodes.map((node) => node.id),
      timelineIds: [],
      queryTags: [],
      featured: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    }],
  };
}
