import { z } from 'zod';
import { record } from 'formats';
import { mergeControls, mergeTheme } from '../network/marks.js';
import { defaultMonitorOptions, type MonitorOptions } from '../plot/plot.js';
import { defaultResultPolicy, type ResultPolicy } from '../results/result-policy.js';
import { preferenceFields, type Preferences } from './definitions.js';
import { networkSchema, monitorSchema } from './view-schemas.js';

const layer = z.string().trim().min(1);
const map = z.strictObject({
  url: z.url({ protocol: /^https$/ }).refine(value => {
    const url = new URL(value);
    return !url.username && !url.password;
  }),
  label: layer, attribution: layer.optional(), lines: z.array(layer).min(1),
  land: layer.optional(), water: layer.optional(),
});

/** Deployment settings for rendering, results and browser defaults. */
export const rendererSchema = z.strictObject({
  budget: z.strictObject({ bytes: z.int().positive().exactOptional(), uploadPerFrame: z.int().positive().exactOptional(),
    tiles: z.int().positive().exactOptional(), drawPerFrame: z.int().positive().exactOptional() }),
  deadlineMs: z.int().min(1).max(2147483647),
  results: z.strictObject({ packetBytes: z.int().min(32).max(8 << 20).exactOptional(), pendingBytes: z.int().min(1).exactOptional() }),
  preferences: z.strictObject(Object.fromEntries(Object.entries(preferenceFields).map(([key, field]) => [key, field.schema.unwrap()]))).partial(),
  geography: z.record(z.string().regex(/^[a-z][a-z0-9_-]*$/).refine(key => key !== 'none'), map),
  network: networkSchema, plot: monitorSchema,
}).partial();
export type RendererSettings = z.infer<typeof rendererSchema>;

const defaultDeadlineMs = 30_000;
let deadlineMs = defaultDeadlineMs;
/** How long the renderer may take to start, as the deployment sets it. */
export function setRenderDeadline(deadline = defaultDeadlineMs) { deadlineMs = deadline; }
/** `life`, ended too once the renderer has taken longer to start than the deployment allows. */
export function renderSignal(life?: AbortSignal): AbortSignal {
  const deadline = AbortSignal.timeout(deadlineMs);
  return life ? AbortSignal.any([life, deadline]) : deadline;
}

export const sitePreferences = (site: RendererSettings) => (site.preferences ?? {}) as Partial<Preferences>;
export function resultPolicy(site: RendererSettings): ResultPolicy { return { ...defaultResultPolicy, ...site.results }; }

/** How the monitor draws: `layers`, each read by its schema, over the defaults; the site's, then the browser's. */
export function monitorOptions(...layers: unknown[]): MonitorOptions {
  let options = { ...defaultMonitorOptions };
  for (const layer of layers) {
    if (!record(layer)) continue;
    const next = layer as Partial<MonitorOptions>;
    options = { ...options, ...next,
      ...next.x && { x: { ...options.x, ...next.x } }, ...next.y && { y: { ...options.y, ...next.y } },
      ...next.theme && { theme: mergeTheme(options.theme ?? {}, next.theme) },
      ...next.controls && { controls: mergeControls(options.controls, next.controls) as NonNullable<MonitorOptions['controls']> },
    };
  }
  return options;
}
