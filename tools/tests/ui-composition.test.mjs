import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("EPOCH selects its fixed dark theme at the document root", () => {
  assert.match(read("../../index.html"), /<html\b[^>]*\bdata-theme="dark"/);
  assert.match(read("../../src/styles.css"), /color-scheme:\s*dark/);
});

test("React UI loads shared token CSS once through the published stylesheet", () => {
  const entry = read("../../src/main.tsx");
  assert.equal((entry.match(/@nobodyworld\/ui-react\/styles\.css/g) ?? []).length, 1);
  assert.doesNotMatch(entry, /@nobodyworld\/ui-tokens\/tokens\.css/);
  assert.ok(entry.indexOf("@nobodyworld/ui-react/styles.css") < entry.indexOf("./styles.css"));
});

test("timeline membership labels use valid Unicode text", () => {
  const bytes = readFileSync(new URL("../../src/components/TimelineRail.tsx", import.meta.url));
  const labels = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  assert.ok(!labels.includes("\uFFFD"));
});
