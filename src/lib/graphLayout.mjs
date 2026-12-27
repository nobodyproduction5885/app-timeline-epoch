// Product-owned, deterministic geometry for the EPOCH browser and Tauri graph.
// Coordinates are CSS-size SVG units: Fit must not shrink labels to a fixed 1400px canvas.
const COLUMN_TARGET = 215;
const ROW_PITCH = 205;
const NODE_EDGE_RADIUS = 22;

function year(node) {
  return node.yearStart ?? node.yearEnd ?? Number.POSITIVE_INFINITY;
}

export function orderGraphNodes(nodes) {
  return [...nodes].sort((left, right) =>
    (left.depth ?? 0) - (right.depth ?? 0) ||
    year(left) - year(right) ||
    left.title.localeCompare(right.title)
  );
}

export function layoutGraph(nodes, viewportWidth, viewportHeight) {
  const width = Math.max(320, Math.floor(Number.isFinite(viewportWidth) ? viewportWidth : 800));
  const visibleHeight = Math.max(420, Math.floor(Number.isFinite(viewportHeight) ? viewportHeight : 560));
  const columns = Math.max(1, Math.min(Math.max(nodes.length, 1), Math.floor(width / COLUMN_TARGET)));
  const ordered = orderGraphNodes(nodes);
  const rows = Math.ceil(ordered.length / columns);
  const height = Math.max(visibleHeight, rows * ROW_PITCH + 85);
  const firstY = Math.max(125, (height - Math.max(0, rows - 1) * ROW_PITCH) / 2);
  const positions = new Map();
  ordered.forEach((node, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    positions.set(node.id, {
      x: (column + 0.5) * (width / columns),
      y: firstY + row * ROW_PITCH,
    });
  });
  return { width, height, columns, rows, positions };
}

// Connect adjacent nodes inside their row. For longer connections the
// horizontal channels sit between rows and the vertical channels between
// columns, outside the title and date bands of intervening entries.
export function claimPath(from, to, cellWidth) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (!dx && !dy) return "";
  const side = dx < 0 ? -1 : 1;
  const entrySide = dx === 0 ? side : -side;
  const start = from.x + side * NODE_EDGE_RADIUS;
  const end = to.x + entrySide * NODE_EDGE_RADIUS;
  if (dy === 0 && Math.abs(dx) <= cellWidth + 1) {
    return `M ${start} ${from.y} Q ${(start + end) / 2} ${from.y - 24 * side} ${end} ${to.y}`;
  }
  const gutter = cellWidth / 2 - 5;
  const exitGutter = from.x + side * gutter;
  const entryGutter = to.x + entrySide * gutter;
  const lane = from.y + (dy < 0 ? -1 : 1) * ROW_PITCH / 2;
  return `M ${start} ${from.y} H ${exitGutter} V ${lane} H ${entryGutter} V ${to.y} H ${end}`;
}

// SVG titles remain short and readable; the complete title stays in <title>
// and in each node's accessible name.
export function wrapGraphTitle(value, maxChars = 21) {
  const words = String(value).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines = [];
  for (const word of words) {
    const current = lines.at(-1) ?? "";
    if (!current || (current.length + word.length + 1 > maxChars)) {
      if (lines.length < 2) lines.push(word);
      else lines[1] += ` ${word}`;
    } else {
      lines[lines.length - 1] = `${current} ${word}`;
    }
  }
  return lines.map((line, index) =>
    index === 1 && line.length > maxChars
      ? `${line.slice(0, maxChars - 1).trimEnd()}…`
      : line.length > maxChars
        ? `${line.slice(0, maxChars - 1).trimEnd()}…`
        : line
  );
}
