import { when, type Expr } from 'latkit';
import type { Extent } from 'solver';
import * as z from 'zod';

export type Anchor = readonly [input: number, output: number];
export type Curve = {
  readonly interpolation: 'linear' | 'pchip';
  readonly anchors: readonly Anchor[];
} & (
  | { readonly domain: 'fixed' }
  | { readonly domain: 'shown' | 'all'; readonly center: number | null }
);

/** Fixed knots are in signal units. Automatic knots are fractions of the resolved domain. */
export function extentOf(curve: Curve): Extent {
  return [curve.anchors[0]![0], curve.anchors.at(-1)![0]];
}

export function linearCurve(range: Extent, domain: 'shown' | 'all' | Extent, center: number | null): Curve {
  const bounds = typeof domain === 'string' ? [0, 1] as const : domain;
  return { interpolation: 'linear', anchors: [[bounds[0], range[0]], [bounds[1], range[1]]],
    ...typeof domain === 'string' ? { domain, center } : { domain: 'fixed' } };
}

/** A straight trip through the entire palette can use the native colormap unchanged. */
export function identityRamp(curve: Curve) {
  return curve.anchors.length === 2 && curve.anchors[0]![1] === 0 && curve.anchors[1]![1] === 1;
}

export function reframe(curve: Curve, domain: 'shown' | 'all' | Extent, center: number | null): Curve {
  const [lo, hi] = extentOf(curve);
  const [a, b] = typeof domain === 'string' ? [0, 1] : domain;
  const anchors = curve.anchors.map(([x, y]): Anchor =>
    [x === lo ? a : x === hi ? b : a + (b - a) * ((x - lo) / (hi - lo)), y]);
  return { anchors, interpolation: curve.interpolation,
    ...typeof domain === 'string' ? { domain, center } : { domain: 'fixed' } };
}

/** Linear and shape-preserving cubic segments reach their extrema at anchors. */
export function outputExtent({ anchors }: Curve): Extent {
  let low = Infinity, high = -Infinity;
  for (const [, value] of anchors) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  return [low, high];
}

/** Fit the entire curve to a new output range, including reversed and non-monotone mappings. */
export function rescaleOutputs(curve: Curve, [low, high]: Extent): Curve {
  if (!Number.isFinite(low) || !Number.isFinite(high) || !Number.isFinite(high - low) || high <= low)
    throw new Error('Enter an increasing output range.');
  const [min, max] = outputExtent(curve);
  const [start, end] = extentOf(curve);
  const anchors = curve.anchors.map(([x, y]): Anchor => {
    // A flat curve has no vertical span. Use its input positions to open it into a line.
    const t = min === max ? (x - start) / (end - start) : (y - min) / (max - min);
    return [x, t === 0 ? low : t === 1 ? high : low + t * (high - low)];
  });
  return { ...curve, anchors };
}

export function validateCurve(curve: Curve) {
  if (curve.anchors.length < 2) throw new Error('A curve needs two endpoints.');
  let last = -Infinity;
  for (const [x, y] of curve.anchors) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Curve points must be finite.');
    if (x <= last) throw new Error('Curve inputs must increase.');
    last = x;
  }
  if (curve.domain !== 'fixed') {
    const [a, b] = extentOf(curve);
    if (a !== 0 || b !== 1) throw new Error('Automatic curves must span 0 to 100%.');
    if (curve.center !== null && !Number.isFinite(curve.center)) throw new Error('Enter a finite center.');
  }
}

const shape = { interpolation: z.enum(['linear', 'pchip']), anchors: z.array(z.tuple([z.number(), z.number()])) };
/** A curve as it is kept. */
export const curveSchema: z.ZodType<Curve> = z.discriminatedUnion('domain', [
  z.object({ ...shape, domain: z.literal('fixed') }),
  z.object({ ...shape, domain: z.enum(['shown', 'all']), center: z.number().nullable() }),
]).refine(curve => { try { validateCurve(curve); return true; } catch { return false; } });

interface Segment { x: number; width: number; a: number; b: number; c: number; d: number }

function tangents(width: number[], slope: number[]) {
  // One-sided endpoint estimates, clipped to the slope of the adjacent interval.
  function edge(i: number, j: number) {
    const h = width[i]!, k = width[j]!, m = slope[i]!, n = slope[j]!;
    const t = ((2 * h + k) * m - h * n) / (h + k);
    if (t * m <= 0) return 0;
    return m * n < 0 && Math.abs(t) > 3 * Math.abs(m) ? 3 * m : t;
  }
  const result = [edge(0, 1)];
  for (let i = 1; i < slope.length; i++) {
    const left = slope[i - 1]!, right = slope[i]!;
    // A local extremum or either end of a plateau has zero slope.
    const a = 2 * width[i]! + width[i - 1]!, b = width[i]! + 2 * width[i - 1]!;
    result.push(left * right <= 0 ? 0 : (a + b) / (a / left + b / right));
  }
  result.push(edge(slope.length - 1, slope.length - 2));
  return result;
}

/** Coefficients use local coordinates in [0,1] to avoid cancellation around large input offsets. */
const cache = new WeakMap<Curve, Segment[]>();
function segments(curve: Curve) {
  const known = cache.get(curve);
  if (known) return known;
  validateCurve(curve);
  const p = curve.anchors, left = p.slice(0, -1);
  const width = left.map(([x], i) => p[i + 1]![0] - x);
  const delta = left.map(([, y], i) => p[i + 1]![1] - y);
  const slopes = curve.interpolation === 'pchip' && left.length > 1
    ? tangents(width, delta.map((d, i) => d / width[i]!)) : null;
  const result = left.map(([x, d], i) => {
    const h = width[i]!, diff = delta[i]!;
    const c = slopes ? h * slopes[i]! : diff, end = slopes ? h * slopes[i + 1]! : diff;
    return { x, width: h, a: slopes ? c + end - 2 * diff : 0, b: slopes ? 3 * diff - 2 * c - end : 0, c, d };
  });
  cache.set(curve, result);
  return result;
}

/** Evaluate the same polynomial used by the renderer, for drawing and editing. */
export function curveValue(curve: Curve, x: number) {
  const parts = segments(curve);
  const part = parts.find(s => x < s.x + s.width) ?? parts.at(-1)!;
  const t = Math.max(0, Math.min(1, (x - part.x) / part.width));
  return ((part.a * t + part.b) * t + part.c) * t + part.d;
}

/** The curve of `source`, for the renderer. */
export function curveExpression(curve: Curve, source: Expr): Expr {
  let input = source;
  if (curve.domain !== 'fixed') {
    let scaled = source.scale(0, 1);
    if (curve.domain === 'all') scaled = scaled.domain('all');
    if (curve.center !== null) scaled = scaled.center(curve.center);
    input = scaled;
  }
  const parts = segments(curve);
  function piece(lo: number, hi: number): Expr {
    if (lo !== hi) {
      const mid = Math.ceil((lo + hi) / 2);
      return when(input.lt(parts[mid]!.x)).then(piece(lo, mid - 1)).otherwise(piece(mid, hi));
    }
    const { x, width, a, b, c, d } = parts[lo]!;
    const t = input.sub(x).div(width).clamp(0, 1);
    return a === 0 && b === 0 ? t.mul(c).add(d) : t.mul(a).add(b).mul(t).add(c).mul(t).add(d);
  }
  return piece(0, parts.length - 1);
}
