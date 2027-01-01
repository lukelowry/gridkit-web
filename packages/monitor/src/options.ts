import { colormaps, type Axis, type Colormap, type Controls, type Follow, type Glow, type Interpolation } from 'latkit';
import { categorical, type Curve, type Palette } from 'mapping';
import type { Field } from 'preferences';
import { controlsSchema, mergeControls, mergeTheme, type ThemeOptions } from 'renderer';
import { groupings, type Grouping } from 'run';
import type { TimeRange } from 'solver';
import * as z from 'zod';

/** What colors a trace that no quantity colors: each series its own, or its value along an axis or in time. */
export const traceColors = { series: 'Series', x: 'X', value: 'Y', time: 'Time' } as const;
const displays = ['auto', 'lines', 'range'] as const;
/** An axis, but for its title, which says what it shows, and its grid lines, which follow `grid`. */
type SiteAxis = Omit<Axis, 'label' | 'grid'>;

/** How the plot draws. */
export interface MonitorOptions {
  readonly follow: Follow | null;
  readonly windowSeconds: number;
  /** Whether it draws past the time shown. */
  readonly ahead: boolean;
  readonly width: number;
  readonly interpolation: Interpolation;
  /** `auto` draws a dense quantity over time by its range and mean. */
  readonly display: typeof displays[number];
  readonly groupBy: Grouping;
  /** Fills each line to zero, while it is one of values over time. */
  readonly fillToZero: boolean;
  readonly grid: boolean;
  readonly colorBy: keyof typeof traceColors;
  /** The colors of the series, and of any scale without its own. */
  readonly palette?: Colormap;
  /** The colors of each quantity as it is measured, and of time, by `scaleKey`. */
  readonly colors?: Readonly<Record<string, { readonly colormap: Palette; readonly curve: Curve }>>;
  /** The limits of each axis, by `scaleKey` too. */
  readonly xRange?: Readonly<Record<string, TimeRange>>;
  readonly yRange?: Readonly<Record<string, TimeRange>>;
  readonly x?: SiteAxis;
  readonly y?: SiteAxis;
  readonly glow?: Glow | null;
  readonly theme?: ThemeOptions;
  readonly controls?: Controls;
}
/** What a site or a browser sets of them. */
export type MonitorSettings = Partial<MonitorOptions>;

const range = z.tuple([z.number(), z.number()]).refine(([low, high]) => high > low, 'Use an increasing range.');
const axis = z.strictObject({
  hidden: z.boolean(),
  ticks: z.array(z.union([z.number(), z.tuple([z.number(), z.string().nullable()])])).nullable(),
  format: z.enum(['auto', 'fixed', 'scientific', 'engineering']), precision: z.int().min(0).max(15).nullable(),
  unit: z.string().nullable(), minSpan: z.number().positive().nullable(),
}).partial();
const colormap = z.union([z.enum(colormaps().map(({ name }) => name)), z.strictObject({
  kind: z.enum(['sequential', 'diverging', 'cyclic', 'categorical']),
  colors: z.array(z.union([z.string(), z.tuple([z.number().min(0).max(1), z.string()])])).min(1),
  values: z.array(z.union([z.number(), z.string()])).exactOptional(), categories: z.array(z.string()).exactOptional(),
})]);
const shape = {
  interpolation: z.enum(['linear', 'pchip']),
  anchors: z.array(z.tuple([z.number(), z.number().min(0).max(1)])).min(2),
};
const curve = z.discriminatedUnion('domain', [
  z.strictObject({ ...shape, domain: z.literal('all'), center: z.number().nullable() }),
  z.strictObject({ ...shape, domain: z.literal('fixed') }),
]).refine(({ anchors, domain }) => anchors.every(([x], i) => !i || x > anchors[i - 1]![0])
  && (domain === 'fixed' || anchors[0]![0] === 0 && anchors.at(-1)![0] === 1), 'Invalid color curve.');
const schema = z.strictObject({
  follow: z.enum(['trail', 'grow', 'page', 'center']).nullable(),
  windowSeconds: z.number().positive(), ahead: z.boolean(),
  width: z.number().nonnegative().max(64), interpolation: z.enum(['linear', 'stepBefore', 'stepAfter']),
  display: z.enum(displays), groupBy: z.enum(groupings), fillToZero: z.boolean(), grid: z.boolean(),
  colorBy: z.enum(Object.keys(traceColors) as (keyof typeof traceColors)[]),
  palette: colormap,
  colors: z.record(z.string(), z.strictObject({ curve,
    colormap: z.union([z.enum(['sequential', 'diverging']), colormap.refine(map => !categorical(map), 'Use a continuous colormap.')]) })),
  xRange: z.record(z.string(), range), yRange: z.record(z.string(), range), x: axis, y: axis,
  glow: z.strictObject({ radius: z.number().min(0).max(64), opacity: z.number().min(0).max(1).exactOptional(),
    color: z.string().nullable().exactOptional() }).nullable(),
  theme: z.record(z.string(), z.json()), controls: controlsSchema,
}).partial();

export const monitorFields = {
  plot: {
    schema: schema as unknown as z.ZodType<MonitorSettings>, initial: {},
    over: (site, own) => ({ ...site, ...own,
      ...own.x && { x: { ...site.x, ...own.x } }, ...own.y && { y: { ...site.y, ...own.y } },
      ...own.theme && { theme: mergeTheme(site.theme ?? {}, own.theme) },
      ...own.controls && { controls: mergeControls(site.controls, own.controls)! },
    }),
  } satisfies Field<MonitorSettings> as Field<MonitorSettings>,
};
/** How the plot draws, as `settings` leave it. */
export const monitorOptions = (settings: MonitorSettings = {}): MonitorOptions => ({
  follow: null, windowSeconds: 20, ahead: true, width: 1.5, interpolation: 'linear',
  display: 'auto', groupBy: 'all', fillToZero: false, grid: true, colorBy: 'series', ...settings,
});
