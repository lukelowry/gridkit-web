import type { CaseDocument, Space } from 'formats';

/**
 * How far a case's buses spread, how far apart the devices between them hold them, and how high they are drawn, in position units: plane units or
 * degrees of arc. A case that places every bus needs no layout.
 */
export interface Spread { readonly extent: number; readonly spacing: number; readonly height: number; readonly placed: boolean }
// Quarter steps of a doubling: these measures, and the scene sized by them, change only when the drawing does by a fifth.
const stepped = (value: number) => 2 ** (Math.round(Math.log2(value) * 4) / 4);
// Units between the buses latkit's stress layout places, which places those the case does not.
const stressGap = 40;

/** Measured of the coordinates and ends the page holds, reading no row. */
export function spreadOf(document: CaseDocument, space: Space): Spread {
  const [a, b] = space === 'network' ? ['x', 'y'] : ['longitude', 'latitude'];
  const x = document.busColumn(`placement.${space}.${a}`)!, y = document.busColumn(`placement.${space}.${b}`)!, ends = [...document.ends.values()];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, count = 0;
  for (let i = 0; i < x.length; i++) {
    if (!Number.isFinite(x[i])) continue;
    x0 = Math.min(x0, x[i]!); x1 = Math.max(x1, x[i]!);
    y0 = Math.min(y0, y[i]!); y1 = Math.max(y1, y[i]!);
    count++;
  }
  const total = x.length, placed = count === total;
  // A lone positioned bus has no spacing or elevation range; its marker is drawn in pixels.
  if (placed && count === 1) return { extent: 0, spacing: 0, height: 0, placed };
  const sized = (extent: number, spacing: number): Spread => {
    extent = stepped(extent);
    return { extent, spacing: stepped(spacing), height: extent * 0.15, placed };
  };
  if (count < 2) return sized(stressGap * Math.sqrt(Math.max(total, 1)), stressGap);
  const every = Math.max(1, Math.floor(ends.reduce((sum, { from }) => sum + from.length, 0) / 512)), lengths: number[] = [];
  for (const { from, to } of ends) for (let i = 0; i < from.length; i += every) {
    const length = Math.hypot(x[from[i]!]! - x[to[i]!]!, y[from[i]!]! - y[to[i]!]!);
    if (length > 0) lengths.push(length);
  }
  lengths.sort((p, q) => p - q);
  const extent = Math.max(x1 - x0, y1 - y0);
  return sized(extent, lengths[lengths.length >> 1] ?? extent / Math.sqrt(count));
}
