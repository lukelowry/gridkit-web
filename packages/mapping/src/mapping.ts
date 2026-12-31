import type { FieldInfo } from 'formats';
import type { Colormap, Expr, ExprNode } from 'latkit';
import type { Extent } from 'solver';
import * as z from 'zod';
import { curveExpression, curveSchema, extentOf, identityRamp, validateCurve, type Curve } from './curve.js';
import { drawn, paletteSchema, type Look, type Palette } from './palettes.js';

/**
 * What a property of a mark is mapped by, as its editor shows it and as it is kept. A `scale` runs a number through a curve to the
 * property's own values, and a `colormap` through a curve along a palette; either can read how far its signal goes whichever way.
 */
export type Mapping =
  /** Nothing, where it would inherit a mapping. */
  | { readonly kind: 'off' }
  /** The signal as it is. */
  | { readonly kind: 'field'; readonly field: string }
  | { readonly kind: 'scale'; readonly field: string; readonly magnitude: boolean; readonly curve: Curve }
  | { readonly kind: 'colormap'; readonly field: string; readonly magnitude: boolean; readonly palette: Palette; readonly curve: Curve }
  /** A color for each series, which reads no signal. */
  | { readonly kind: 'series'; readonly palette: Colormap };
export type Scaled = Extract<Mapping, { curve: Curve }>;
const scaled = { field: z.string(), magnitude: z.boolean(), curve: curveSchema };
/** A mapping as it is kept. */
export const mappingSchema: z.ZodType<Mapping> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('off') }),
  z.object({ kind: z.literal('field'), field: z.string() }),
  z.object({ kind: z.literal('scale'), ...scaled }),
  z.object({ kind: z.literal('colormap'), ...scaled, palette: paletteSchema }),
]);

/** What a property takes at most: a size is never negative, and an opacity or a place along a line is a fraction. */
type Limit = 'nonnegative' | 'fraction';
/** A property of a mark a signal can map to: its name, how it is edited, what it outputs unless told otherwise, and which signals it takes. */
export interface Property {
  readonly path: string;
  readonly title: string;
  /** A `direct` property reads its signal unchanged, and a `label` its text; the others scale it. */
  readonly control: 'color' | 'number' | 'speed' | 'label' | 'direct';
  readonly range: Extent;
  readonly limit?: Limit | undefined;
  readonly unit?: 'px' | '°' | undefined;
  /** Whether a fall and a rise read apart: a height keeps its sign, and a size grows either way. */
  readonly signed?: boolean | undefined;
  takes(signal: FieldInfo): boolean;
}

/** The signal `mapping` reads, if any. */
export const fieldOfMapping = (mapping: Mapping | null | undefined) => mapping && 'field' in mapping ? mapping.field : null;

/** Throws what is wrong with `mapping`, for a property of that `limit`. */
export function checkMapping(mapping: Mapping, limit: Limit | undefined) {
  if (!('curve' in mapping)) return;
  validateCurve(mapping.curve);
  const most = mapping.kind === 'colormap' ? 'fraction' : limit;
  if (!most) return;
  for (const [, value] of mapping.curve.anchors) {
    if (value < 0 || most === 'fraction' && value > 1) throw new Error(`Output value must be ${most === 'fraction' ? 'between 0 and 1' : 'at least 0'}.`);
  }
}

/**
 * What latkit draws of a mapping that reads a signal, the one place one becomes an expression: `read` answers where the signal's
 * values are, and `look` its shared palettes.
 */
export function expression(mapping: Extract<Mapping, { field: string }>, read: (field: string) => Expr, look: Pick<Look, 'sequential' | 'diverging' | 'dark'>): ExprNode {
  const signal = read(mapping.field);
  if (mapping.kind === 'field') return signal.toJSON();
  const value = mapping.magnitude ? signal.abs() : signal, { curve } = mapping, { anchors } = curve;
  const domain = curve.domain === 'fixed' ? { domain: [...extentOf(curve)] }
    : { ...curve.domain === 'all' && { domain: 'all' }, ...curve.center !== null && { center: curve.center } };
  // A straight line stays in the renderer's own form; any other is worked out of the value.
  const straight = anchors.length === 2 && curve.interpolation === 'linear';
  if (mapping.kind === 'scale')
    return straight ? { scale: [anchors[0]![1], anchors[1]![1]], value: value.toJSON(), ...domain } as ExprNode : curveExpression(curve, value).toJSON();
  const colormap = drawn(mapping.palette, look);
  return (straight && identityRamp(curve) ? { colormap, value: value.toJSON(), ...domain }
    : { colormap, value: curveExpression(curve, value).toJSON(), domain: [0, 1] }) as ExprNode;
}
