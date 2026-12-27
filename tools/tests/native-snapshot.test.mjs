import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { readEpochNativeSnapshot } from "../epoch-native-snapshot.mjs";

function fixture(t, { wal = false } = {}) {
  const temporaryRoot = resolve(tmpdir());
  const directory = mkdtempSync(join(temporaryRoot, "epoch-native-snapshot-test-"));
  const path = join(directory, "epoch.sqlite3");
  const writer = new DatabaseSync(path);
  t.after(() => {
    writer.close();
    assert(resolve(directory).startsWith(temporaryRoot + sep));
    rmSync(directory, { recursive: true, force: true });
  });
  if (wal) writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
  writer.exec(`
    CREATE TABLE epoch_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE nodes (
      id TEXT PRIMARY KEY, title_norm TEXT NOT NULL, year_start INTEGER,
      year_end INTEGER, doc TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE claims (
      id TEXT PRIMARY KEY, subject_id TEXT NOT NULL REFERENCES nodes(id),
      object_id TEXT NOT NULL REFERENCES nodes(id), relation TEXT NOT NULL,
      confidence REAL NOT NULL, doc TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE timelines (
      id TEXT PRIMARY KEY, title_norm TEXT NOT NULL, doc TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE suggestions (
      id TEXT PRIMARY KEY, subject_id TEXT NOT NULL REFERENCES nodes(id),
      object_id TEXT NOT NULL REFERENCES nodes(id), relation TEXT NOT NULL,
      score REAL NOT NULL, reason TEXT NOT NULL, state TEXT NOT NULL,
      created_at TEXT NOT NULL, UNIQUE(subject_id, object_id, relation, state)
    );
    INSERT INTO epoch_meta VALUES ('schema_version', '1');
    INSERT INTO nodes VALUES ('b', 'second', 2026, NULL, '{"title":"Second"}', '2026-10-28');
    INSERT INTO nodes VALUES ('a', 'first', 2025, NULL, '{"title":"First"}', '2026-10-27');
    INSERT INTO claims VALUES ('c', 'a', 'b', 'associated_with', 0.5, '{"summary":"Claim"}', '2026-10-28');
    INSERT INTO timelines VALUES ('t', 'timeline', '{"nodeIds":["a","b"]}', '2026-10-28');
    INSERT INTO suggestions VALUES ('s', 'a', 'b', 'associated_with', 0.5, 'Candidate', 'pending', '2026-10-28');
  `);
  return { path, writer };
}

test("native snapshot retains all logical records in stable order without changing SQLite", t => {
  const { path, writer } = fixture(t);
  const bytes = readFileSync(path);
  const version = writer.prepare("PRAGMA data_version").get().data_version;
  const before = readEpochNativeSnapshot(path);
  assert.deepEqual(readEpochNativeSnapshot(path), before);
  assert.deepEqual(before.nodes.map(row => row.id), ["a", "b"]);
  assert.equal(before.nodes[0].updated_at, "2026-10-27");
  assert.equal(before.claims[0].confidence, 0.5);
  assert.equal(before.timelines[0].doc, '{"nodeIds":["a","b"]}');
  assert.equal(before.suggestions[0].state, "pending");
  assert.equal(writer.prepare("PRAGMA data_version").get().data_version, version);
  assert.deepEqual(readFileSync(path), bytes);
});

test("native snapshot exposes same-count record edits while the application holds a WAL connection", t => {
  const { path, writer } = fixture(t, { wal: true });
  const before = readEpochNativeSnapshot(path);
  writer.exec("UPDATE nodes SET doc = '{\"title\":\"Changed\"}', updated_at = 'changed' WHERE id = 'a'");
  const after = readEpochNativeSnapshot(path);
  assert.equal(after.nodes.length, before.nodes.length);
  assert.equal(after.nodes[0].doc, '{"title":"Changed"}');
  assert.throws(() => assert.deepEqual(after, before), assert.AssertionError);
});

test("native snapshot exposes metadata changes that graph counts cannot detect", t => {
  const { path, writer } = fixture(t);
  const before = readEpochNativeSnapshot(path);
  writer.exec("UPDATE epoch_meta SET value = '2' WHERE key = 'schema_version'");
  const after = readEpochNativeSnapshot(path);
  assert.deepEqual(after.nodes, before.nodes);
  assert.throws(() => assert.deepEqual(after, before), assert.AssertionError);
});

test("native snapshot refuses unexpected or missing product tables", t => {
  const { path, writer } = fixture(t);
  writer.exec("CREATE TABLE future_records (id TEXT PRIMARY KEY)");
  assert.throws(() => readEpochNativeSnapshot(path), /Unexpected EPOCH table set/);
  writer.exec("DROP TABLE future_records; DROP TABLE suggestions");
  assert.throws(() => readEpochNativeSnapshot(path), /Unexpected EPOCH table set/);
});

test("native snapshot never creates an absent database", t => {
  const { path } = fixture(t);
  const missing = path + ".missing";
  assert.throws(() => readEpochNativeSnapshot(missing));
  assert.equal(existsSync(missing), false);
});
