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

test("enabled danger labels meet 4.5:1 contrast in the dark theme, including hover", () => {
  const tokens = read("../../vendor/ui-tokens/dist/tokens.css");
  const dark = tokens.match(/\[data-theme="dark"\]\s*\{([^}]+)\}/)?.[1];
  assert.ok(dark);
  const styles = read("../../src/styles.css");
  assert.doesNotMatch(styles, /\.nw-button--danger/);
  const controls = read("../../vendor/ui-react/dist/styles.css");
  assert.match(controls, /\.nw-button--danger\s*\{\s*color:\s*#fff;\s*background:\s*var\(--nw-color-action-danger\);/);
  assert.match(controls, /\.nw-button--danger:hover:not\(:disabled\)\s*\{\s*background:\s*var\(--nw-color-action-danger-hover\);/);

  function luminance(name) {
    const hex = dark.match(new RegExp("--nw-color-" + name + ":\\s*#([0-9a-f]{6});", "i"))?.[1];
    assert.ok(hex, name);
    const [r, g, b] = hex.match(/../g).map((byte) => {
      const channel = parseInt(byte, 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  const text = 1; // White label from the verified rule.
  for (const name of ["action-danger", "action-danger-hover"]) {
    const background = luminance(name);
    const ratio = (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
    assert.ok(ratio >= 4.5, name + " contrast was " + ratio.toFixed(2));
  }
});
