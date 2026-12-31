import type { Extent } from 'solver';
import { curveValue, outputExtent, type Anchor, type Curve } from './curve.js';

export const span = ([a, b]: Extent) => b - a;
export const position = (value: number, axis: Extent) => (value - axis[0]) / span(axis);

/** The same line, in fractions from the bottom left, drives drawing and hit testing. */
export function trace(curve: Curve, x: Extent, y: Extent): Anchor[] {
  const line: Anchor[] = [];
  const smooth = curve.interpolation === 'pchip' && curve.anchors.length > 2;
  for (const [i, [a, b]] of curve.anchors.entries()) {
    line.push([position(a, x), position(b, y)]);
    const next = curve.anchors[i + 1];
    if (!smooth || !next) continue;
    // Even short, steep intervals need enough samples to follow their curvature.
    const width = next[0] - a, steps = Math.max(12, Math.ceil(160 * width / span(x)));
    for (let j = 1; j < steps; j++) {
      const input = a + width * j / steps;
      line.push([position(input, x), position(curveValue(curve, input), y)]);
    }
  }
  return line;
}

/** The line in a 100 by 100 view, from the top left. */
export const pathOf = (line: readonly Anchor[]) => line.map(([a, b], i) => (i ? 'L' : 'M') + a * 100 + ',' + (1 - b) * 100).join(' ');
export const curvePath = (curve: Curve, x: Extent, y: Extent) => pathOf(trace(curve, x, y));

/** The outputs a curve spans, or `range` for a flat one. */
export function outputsOf(curve: Curve, range: Extent): Extent {
  const outputs = outputExtent(curve);
  return outputs[0] === outputs[1] ? range : outputs;
}

/** Closest point on the displayed line, measured in pixels so steep segments are just as easy to grab. */
export function nearestInput(line: readonly Anchor[], width: number, height: number, x: number, y: number, reach: number) {
  let best = reach * reach, input: number | undefined;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = line[i - 1]!, [c, d] = line[i]!;
    const dx = (c - a) * width, dy = (d - b) * height;
    const u = x - a * width, v = y - b * height;
    const t = Math.max(0, Math.min(1, (u * dx + v * dy) / (dx * dx + dy * dy)));
    const distance = (u - t * dx) ** 2 + (v - t * dy) ** 2;
    if (distance <= best) { best = distance; input = a + t * (c - a); }
  }
  return input;
}
