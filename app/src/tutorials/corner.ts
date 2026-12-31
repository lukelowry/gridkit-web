export interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
interface Edges { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** How far the note stands from the edges of its stage, and from what it keeps clear of. */
export const gap = 12;

/**
 * Where a note of `w` by `h` can stand in `stage`: its corners, those at the foot first. A stage too narrow for two notes side by side
 * has one corner at the foot and one at the top, so the note never shuffles sideways.
 */
export function corners(stage: Edges, w: number, h: number): Box[] {
  const left = stage.left + gap, right = stage.right - gap - w, foot = stage.bottom - gap - h, top = stage.top + gap;
  return [foot, top].flatMap(y => [left, right - left < w ? left : right].map(x => ({ x, y, w, h })));
}

const meet = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/**
 * Which of `spots` covers least of what has to show: the lit control first, then the middle of what holds focus, then a menu or a
 * message. The note keeps the one it is in, `now`, until another is better.
 */
export function clearest(spots: readonly Box[], now: number, { lit, focused, over }: { lit: Box | null; focused: Box | null; over: readonly Box[] }) {
  const around = lit && { x: lit.x - gap, y: lit.y - gap, w: lit.w + 2 * gap, h: lit.h + 2 * gap };
  const middle = focused && { x: focused.x + focused.w / 2, y: focused.y + focused.h / 2, w: 0, h: 0 };
  const costs = spots.map(spot => (around && meet(spot, around) ? 4 : 0) + (middle && meet(spot, middle) ? 2 : 0) + (over.some(box => meet(spot, box)) ? 1 : 0));
  const least = Math.min(...costs);
  return costs[now] === least ? now : costs.indexOf(least);
}
