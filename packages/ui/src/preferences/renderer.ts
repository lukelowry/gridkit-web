import { z } from 'zod';
import { record } from '@gridkit/library';
import { mergeControls, mergeTheme } from '../domain/views.js';
import { defaultMonitorOptions, type MonitorOptions } from '../simulation/plot.js';
import { defaultResultPolicy, type ResultPolicy } from '../simulation/result-policy.js';
import { preferenceFields, type Preferences } from './definitions.js';

import { networkSchema, monitorSchema } from '../domain/view-schemas.js';
export { networkSchema, monitorSchema } from '../domain/view-schemas.js';

/** What the deployment sets: the GPU's limits, how long the renderer may take to start, how results move, and defaults under the browser's. */
export const rendererSchema = z.strictObject({
  budget: z.strictObject({ bytes: z.int().positive().exactOptional(), uploadPerFrame: z.int().positive().exactOptional(),
    tiles: z.int().positive().exactOptional(), drawPerFrame: z.int().positive().exactOptional() }),
  deadlineMs: z.int().min(1).max(2147483647),
  results: z.strictObject({ packetBytes: z.int().min(32).max(8 << 20).exactOptional(), pendingBytes: z.int().min(1).exactOptional() }),
  preferences: z.strictObject(Object.fromEntries(Object.entries(preferenceFields).map(([key, field]) => [key, field.schema.unwrap()]))).partial(),
  network: networkSchema, plot: monitorSchema,
}).partial();
export type RendererSettings = z.infer<typeof rendererSchema>;

export const sitePreferences = (site: RendererSettings) => (site.preferences ?? {}) as Partial<Preferences>;
export function resultPolicy(site: RendererSettings): ResultPolicy { return { ...defaultResultPolicy, ...site.results }; }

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
