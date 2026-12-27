export interface GraphLayoutNode {
  id: string;
  title: string;
  yearStart?: number | null;
  yearEnd?: number | null;
  depth?: number;
}
export interface GraphPoint { x: number; y: number }
export interface GraphLayout {
  width: number;
  height: number;
  columns: number;
  rows: number;
  positions: Map<string, GraphPoint>;
}
export function orderGraphNodes<T extends GraphLayoutNode>(nodes: T[]): T[];
export function layoutGraph(nodes: readonly GraphLayoutNode[], viewportWidth: number, viewportHeight: number): GraphLayout;
export function claimPath(from: GraphPoint, to: GraphPoint, cellWidth: number): string;
export function wrapGraphTitle(value: string, maxChars?: number): string[];
