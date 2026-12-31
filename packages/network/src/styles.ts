import { equal } from 'formats';
import * as z from 'zod';
import type { Mark } from './marks.js';

const fraction = z.number().min(0).max(1), visible = z.boolean().exactOptional();
/** In pixels, or in the drawing's own units. */
const size = z.union([z.number().nonnegative(), z.strictObject({ units: z.number().nonnegative() })]);
const offset = z.union([z.number(), z.strictObject({ units: z.number() })]);
const symbol = z.strictObject({ symbol: z.strictObject({
  paths: z.array(z.string()).min(1), index: z.int().nonnegative().exactOptional(), stroke: size.exactOptional(),
}) });
const glow = z.strictObject({ radius: z.number().min(0).max(64), opacity: fraction.exactOptional(), color: z.string().exactOptional() });
const markerShapes = ['ellipse', 'rectangle', 'rounded', 'diamond'] as const;
const marker = z.strictObject({
  marker: z.union([z.enum(markerShapes), symbol]), at: fraction.exactOptional(), offset: offset.exactOptional(), size: size.exactOptional(),
  color: z.string().exactOptional(), visible,
});
export const mostMarkers = 4;

/** How each mark draws beside what it is mapped by. What it leaves out draws as latkit does. */
export const stylesSchema = z.strictObject({
  buses: z.strictObject({
    visible, marker: z.union([z.enum([...markerShapes, 'block', 'none']), symbol]).exactOptional(), glow: glow.exactOptional(),
  }).exactOptional(),
  branches: z.strictObject({
    visible, route: z.enum(['straight', 'geodesic']).exactOptional(), dash: z.boolean().exactOptional(), glow: glow.exactOptional(),
    meet: z.enum(['center', 'nearest']).exactOptional(),
    /** Where along a branch one end's color turns into the other's: at a point, or between two. */
    blend: z.union([fraction, z.tuple([fraction, fraction])]).exactOptional(),
    markers: z.array(marker).max(mostMarkers).exactOptional(),
  }).exactOptional(),
});
export type Styles = z.infer<typeof stylesSchema>;
export type Style<M extends Mark = Mark> = NonNullable<Styles[M]>;
export type GlowStyle = z.infer<typeof glow>;
export type MarkerStyle = z.infer<typeof marker>;
export type SymbolStyle = z.infer<typeof symbol>['symbol'];
const ring = 'a.55 .55 0 1 0 0 1.1a.55 .55 0 1 0 0-1.1z';
/** The symbols to choose without drawing one. A new one starts from the diamond. */
export const symbols = {
  diamond: { symbol: { paths: ['M0 -1L1 0L0 1L-1 0Z'] } }, transformer: { symbol: { paths: [`M0 -.9${ring} M0 -.2${ring}`], stroke: 1.5 } },
} satisfies Record<string, { readonly symbol: SymbolStyle }>;
/** Some of a style's options, or undefined for each to draw as latkit does. */
export type Change<T> = { readonly [K in keyof T]?: T[K] | undefined };

const unset: { readonly [M in Mark]: Style<M> } = {
  buses: { visible: true, marker: 'ellipse' },
  branches: { visible: true, route: 'straight', dash: false, meet: 'center', markers: [] },
};

/** `value` with `change` made, without what that leaves undefined. */
export const changed = <T extends object>(value: T, change: Change<T>) =>
  Object.fromEntries(Object.entries({ ...value, ...change }).filter(([, option]) => option !== undefined)) as T;

/** `styles` with `change` made to one mark's. An option that says what latkit does anyway is left out, and so is a mark without any. */
export function restyled<M extends Mark>(styles: Styles, mark: M, change: Change<Style<M>>): Styles {
  const { [mark]: own, ...rest } = styles, drawn: Record<string, unknown> = unset[mark];
  const next = Object.entries(changed({ ...own }, change)).filter(([key, value]) => !equal(value, drawn[key]));
  return next.length ? { ...rest, [mark]: Object.fromEntries(next) } : rest;
}
