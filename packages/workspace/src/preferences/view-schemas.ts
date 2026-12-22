import { z } from 'zod';
import { colormaps } from 'latkit';
import { categorical, groupings, traceColors, traceDisplays } from '../plot/plot.js';
import { readMark } from '../network/marks.js';

const object = z.record(z.string(), z.json());
const range = z.tuple([z.number(), z.number()]).refine(([low, high]) => high > low, 'Use an increasing range.');
const axis = z.strictObject({
  hidden: z.boolean(),
  ticks: z.array(z.union([z.number(), z.tuple([z.number(), z.string().nullable()])])).nullable(),
  format: z.enum(['auto', 'fixed', 'scientific', 'engineering']), precision: z.int().min(0).max(15).nullable(),
  unit: z.string().nullable(), minSpan: z.number().positive().nullable(),
}).partial();

const presets = z.enum(['none', 'inspect']);
const reach = z.number().nonnegative().nullable().optional();
const controls = z.union([presets, z.strictObject({
  gestures: z.record(z.string(), z.enum(['pan', 'turn', 'tilt', 'zoom', 'box', 'zoomBox', 'connect', 'none'])),
  keyboard: z.boolean(), hover: z.boolean(), pickRadius: z.number().nonnegative(), cycle: z.boolean(), press: z.number().nonnegative(), delete: z.boolean(),
  motion: z.enum(['system', 'full', 'reduced']), fps: z.number().positive(),
  reach: z.union([z.enum(['fit', 'space']), z.strictObject({ zoomOut: reach, zoomIn: reach, pan: reach })]),
}).partial()]);
const title = z.union([z.string(), z.strictObject({ text: z.string(), subtitle: z.string().nullable().optional(),
  place: z.enum(['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right']).nullable().optional() }), z.null()]);
const gridStep = z.strictObject({ step: z.number().positive().nullable().optional() });
const grid = z.union([z.enum(['off', 'lines', 'dots']), z.strictObject({ lines: gridStep }), z.strictObject({ dots: gridStep })]);
const earth = z.strictObject({ projection: z.enum(['mercator', 'globe']), daylight: z.number().nullable(), atmosphere: z.boolean(), grid }).partial();
const plane = z.strictObject({ y: z.enum(['down', 'up']), grid }).partial();
const palette = z.union([z.enum(colormaps().map(p => p.name)), z.strictObject({
  kind: z.enum(['sequential', 'diverging', 'cyclic', 'categorical']),
  colors: z.array(z.union([z.string(), z.tuple([z.number().min(0).max(1), z.string()])])).min(1),
  values: z.array(z.union([z.number(), z.string()])).optional(), categories: z.array(z.string()).optional(),
})]);

const curve = {
  interpolation: z.enum(['linear', 'pchip']),
  anchors: z.array(z.tuple([z.number(), z.number().min(0).max(1)])).min(2),
};
const colorCurve = z.discriminatedUnion('domain', [
  z.strictObject({ ...curve, domain: z.literal('all'), center: z.number().nullable() }),
  z.strictObject({ ...curve, domain: z.literal('fixed') }),
]).refine(({ anchors, domain }) => anchors.every(([x], i) => !i || x > anchors[i - 1]![0])
  && (domain === 'fixed' || anchors[0]![0] === 0 && anchors.at(-1)![0] === 1), 'Invalid color curve.');

export const monitorSchema = z.strictObject({
  follow: z.enum(['trail', 'grow', 'page', 'center']).nullable(),
  windowSeconds: z.number().positive(), ahead: z.boolean(),
  width: z.number().nonnegative().max(64), interpolation: z.enum(['linear', 'stepBefore', 'stepAfter']),
  display: z.enum(traceDisplays), fillToZero: z.boolean(),
  groupBy: z.enum(groupings), colorBy: z.enum(Object.keys(traceColors) as (keyof typeof traceColors)[]),
  grid: z.boolean(),
  colors: z.record(z.string(), z.strictObject({
    curve: colorCurve, colormap: z.union([z.strictObject({ kind: z.enum(['sequential', 'diverging']) }), palette.refine(map => !categorical(map))]),
  })),
  palette, x: axis, y: axis, yRange: z.record(z.string(), range).nullable(), xRange: z.record(z.string(), range).nullable(),
  controls, theme: object, glow: z.strictObject({ radius: z.number().min(0).max(64),
    opacity: z.json().optional(), color: z.string().nullable().optional() }).nullable(),
}).partial();

export const networkSchema = z.strictObject({
  space: z.union([z.enum(['plane', 'earth']), z.strictObject({ earth }), z.strictObject({ plane })]),
  layout: z.union([z.enum(['none', 'stress', 'layered']),
    z.strictObject({ stress: z.strictObject({ gap: z.number().positive().optional() }) }),
    z.strictObject({ layered: z.strictObject({ direction: z.enum(['right', 'left', 'up', 'down']),
      gap: z.number().nonnegative(), rankGap: z.number().nonnegative() }).partial() })]),
  camera: z.strictObject({ center: z.tuple([z.number(), z.number()]),
    pitch: z.number().min(0).max(75), bearing: z.number(), zoom: z.number() }).partial(),
  theme: object, controls, ease: z.number().nonnegative(), title,
  marks: z.array(object.refine(mark => !!readMark(mark), 'Invalid network mark.')),
}).partial();
