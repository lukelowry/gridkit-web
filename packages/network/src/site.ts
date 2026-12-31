import type { Camera, Controls, Layout, Space, Title } from 'latkit';
import { record } from 'formats';
import { controlsSchema, type ThemeOptions } from 'renderer';
import * as z from 'zod';
import type { NetworkSettings } from './fields.js';
import type { MapStyle } from './geography.js';

/** What a site sets of the network that its users do not: latkit's own options of a scene. */
export interface NetworkSite {
  readonly space?: Space;
  readonly layout?: Layout;
  readonly camera?: Partial<Extract<Camera, { zoom: number }>>;
  readonly theme?: ThemeOptions;
  readonly controls?: Controls;
  readonly ease?: number;
  readonly title?: Title | null;
}

const title = z.union([z.string(), z.strictObject({ text: z.string(), subtitle: z.string().nullable().optional(),
  place: z.enum(['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right']).nullable().optional() }), z.null()]);
const step = z.strictObject({ step: z.number().positive().nullable().optional() });
const grid = z.union([z.enum(['off', 'lines', 'dots']), z.strictObject({ lines: step }), z.strictObject({ dots: step })]);

export const networkSchema = z.strictObject({
  space: z.union([z.enum(['plane', 'earth']),
    z.strictObject({ earth: z.strictObject({ projection: z.enum(['mercator', 'globe']), daylight: z.number().nullable(), atmosphere: z.boolean(), grid }).partial() }),
    z.strictObject({ plane: z.strictObject({ y: z.enum(['down', 'up']), grid }).partial() })]),
  layout: z.union([z.enum(['none', 'stress', 'layered']),
    z.strictObject({ stress: z.strictObject({ gap: z.number().positive().optional() }) }),
    z.strictObject({ layered: z.strictObject({ direction: z.enum(['right', 'left', 'up', 'down']),
      gap: z.number().nonnegative(), rankGap: z.number().nonnegative() }).partial() })]),
  camera: z.strictObject({ center: z.tuple([z.number(), z.number()]), pitch: z.number().min(0).max(75), bearing: z.number(), zoom: z.number() }).partial(),
  theme: z.record(z.string(), z.json()), controls: controlsSchema, ease: z.number().nonnegative(), title,
}).partial() as unknown as z.ZodType<NetworkSite>;

const layer = z.string().trim().min(1);
const map = z.strictObject({
  url: z.url({ protocol: /^https$/ }).refine(value => {
    const url = new URL(value);
    return !url.username && !url.password;
  }),
  label: layer, attribution: layer.exactOptional(), lines: z.array(layer).min(1), land: layer.exactOptional(), water: layer.exactOptional(),
});
/** The maps a site offers besides the page's own, by the key the geography setting holds. */
export const geographySchema: z.ZodType<Readonly<Record<string, MapStyle>>> =
  z.record(z.string().regex(/^[a-z][a-z0-9_-]*$/).refine(key => key !== 'none'), map);

/** The options of the space a site draws in. */
export const earthOf = ({ space }: NetworkSite) => typeof space === 'object' && 'earth' in space ? space.earth : {};
export const planeOf = ({ space }: NetworkSite) => typeof space === 'object' && 'plane' in space ? space.plane : {};

/** The settings a site's space and camera stand for, which its users can change. */
export function siteSettings(site: NetworkSite): Partial<NetworkSettings> {
  const { space, camera } = site, plane = space === 'plane' || !!record(space)?.plane;
  return {
    ...space !== undefined && { coordinates: plane ? 'plane' : 'earth' },
    ...planeOf(site).y && { planeY: planeOf(site).y },
    ...earthOf(site).projection === 'globe' ? { defaultProjection: 'globe' } : camera?.pitch ? { defaultProjection: 'tilt' } : {},
  };
}
