// EPOCH acceptance evidence only: inspect the generated profile without gaining
// native mutation authority. The caller owns the disposable database path.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

const tableKeys = {
  epoch_meta: "key",
  nodes: "id",
  claims: "id",
  timelines: "id",
  suggestions: "id"
};

export function readEpochNativeSnapshot(databasePath) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    // One read transaction includes metadata, complete records and timestamps,
    // including rows still in WAL. Counts alone cannot detect an edited record.
    database.exec("PRAGMA query_only=ON; BEGIN");
    const tables = database.prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name"
    ).all().map(row => row.name).filter(name => !name.startsWith("sqlite_"));
    assert.deepEqual(tables, Object.keys(tableKeys).sort(),
      "Unexpected EPOCH table set; update the native acceptance snapshot explicitly");
    return Object.fromEntries(Object.entries(tableKeys).map(([table, key]) => [
      table,
      database.prepare(`SELECT * FROM ${table} ORDER BY ${key}`).all()
        .map(row => ({ ...row }))
    ]));
  } finally {
    // Closing ends the read transaction; this connection can never write.
    database.close();
  }
}
