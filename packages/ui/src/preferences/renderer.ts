import { z } from 'zod';
import { record, type SavedViews } from '@gridkit/library';
import type { Budget } from 'latkit';
import { mergeControls, mergeSpace, mergeTheme, readMark, sameMark } from '../domain/views.js';
import { defaultMonitorOptions, type MonitorOptions } from '../simulation/plot.js';
import type { ResultPolicy } from '../simulation/result-policy.js';
import { preferenceFields, type Preferences } from './definitions.js';

import { networkSchema, monitorSchema } from '../domain/view-schemas.js';
export { networkSchema, monitorSchema } from '../domain/view-schemas.js';

export const rendererSchema = z.strictObject({
  budget: z.strictObject({ bytes: z.int().positive(), uploadPerFrame: z.int().positive(), tiles: z.int().positive(), drawPerFrame: z.int().positive() }).partial(),
  deadlineMs: preferenceFields.deadlineMs.schema.unwrap(),
  results: z.strictObject({
    retentionBytes: preferenceFields.retentionBytes.schema.unwrap(), packetBytes: preferenceFields.packetBytes.schema.unwrap(),
    targetTileBytes: preferenceFields.targetTileBytes.schema.unwrap(), recentTileSets: preferenceFields.recentTileSets.schema.unwrap(),
  }).partial(),
  preferences: z.strictObject(Object.fromEntries(Object.entries(preferenceFields).map(([key, field]) => [key, field.schema.unwrap()]))).partial(),
  network: networkSchema, plot: monitorSchema,
}).partial();
export type RendererSettings = z.infer<typeof rendererSchema>;

export function sitePreferences(site: RendererSettings): Partial<Preferences> {
  const budget = site.budget ?? {};
  return { ...site.preferences, ...site.results,
    ...(site.deadlineMs !== undefined && { deadlineMs: site.deadlineMs }),
    ...(budget.bytes !== undefined && { gpuBytes: budget.bytes }),
    ...(budget.tiles !== undefined && { tileBytes: budget.tiles }),
    ...(budget.uploadPerFrame !== undefined && { uploadPerFrame: budget.uploadPerFrame }),
    ...(budget.drawPerFrame !== undefined && { drawPerFrame: budget.drawPerFrame }),
  } as Partial<Preferences>;
}

export function gpuPolicy(v: Preferences): Partial<Budget> {
  return { ...v.gpuBytes && { bytes: v.gpuBytes }, ...v.tileBytes && { tiles: v.tileBytes },
    ...v.uploadPerFrame && { uploadPerFrame: v.uploadPerFrame }, ...v.drawPerFrame && { drawPerFrame: v.drawPerFrame } };
}
export function resultPolicy(v: Preferences): ResultPolicy {
  const { retentionBytes, packetBytes, targetTileBytes, recentTileSets } = v;
  return { retentionBytes, packetBytes, targetTileBytes, recentTileSets };
}

/** Merge structural groups; expressions, ordered arrays and alternate variants are whole values. */
export function networkLayer(base: unknown, own: unknown): unknown {
  const before = record(base), after = record(own);
  if (!before || !after) return own ?? base;
  const merged = { ...before, ...after };
  if (record(after.theme)) merged.theme = mergeTheme(record(before.theme) ?? {}, record(after.theme)!);
  if (after.controls !== undefined) merged.controls = mergeControls(before.controls, after.controls);
  if (record(after.camera)) merged.camera = { ...record(before.camera), ...record(after.camera) };
  if (after.space !== undefined) merged.space = mergeSpace(before.space, after.space);
  if (Array.isArray(before.marks) && Array.isArray(after.marks)) {
    const options = new Map(before.marks.map(readMark).filter(mark => !!mark).map(mark => [mark.id, mark]));
    merged.marks = after.marks.map(value => {
      const mark = readMark(value), parent = mark && options.get(mark.id);
      return parent && mark && sameMark(parent, mark) ? { ...mark, options: { ...parent.options, ...mark.options } } : value;
    });
  }
  return merged;
}

export function monitorIssue(layer: unknown): string {
  if (layer === undefined) return '';
  const result = monitorSchema.safeParse(layer);
  return result.success ? '' : result.error.issues.map(issue => ['plot', ...issue.path].join('.') + ' ' + issue.message).join('. ');
}

export function monitorOptions(...layers: unknown[]): MonitorOptions {
  let options = { ...defaultMonitorOptions };
  for (const layer of layers) {
    const own = record(layer);
    if (!own) continue;
    const result = monitorSchema.safeParse(own);
    const next = (result.success ? result.data : Object.fromEntries(Object.entries(own).filter(([key, value]) =>
      monitorSchema.safeParse({ [key]: value }).success))) as Partial<MonitorOptions>;
    options = { ...options, ...next,
      ...next.x && { x: { ...options.x, ...next.x } }, ...next.y && { y: { ...options.y, ...next.y } },
      ...next.theme && { theme: mergeTheme(options.theme ?? {}, next.theme) },
      ...next.controls && { controls: mergeControls(options.controls, next.controls) as NonNullable<MonitorOptions['controls']> },
    };
  }
  return options;
}

export function scopedViews(site: RendererSettings, browser: SavedViews): SavedViews {
  const network = networkLayer(site.network, browser.network);
  return { ...browser, ...(network !== undefined && { network }) };
}
