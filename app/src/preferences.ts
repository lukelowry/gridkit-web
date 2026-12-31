import { monitorFields } from 'monitor';
import { geographySchema, networkFields, networkSchema, siteSettings } from 'network';
import { appearanceFields, settings, type Preferences, type Setting, type Values } from 'preferences';
import { rendererFields } from 'renderer';
import { tableFields } from 'table';
import type { IconName } from 'ui';
import { z } from 'zod';
import { exportFields } from './export/fields.js';

/** What the browser keeps for its user. Each part of the page declares its own. */
export const fields = {
  ...appearanceFields,
  dockSide: settings('appearance').choice('', 'Dock position', ['bottom', 'right'], 'right'),
  ...rendererFields, ...networkFields, ...monitorFields, ...tableFields, ...exportFields,
};
export type AppFields = typeof fields;
export type AppPreferences = Preferences<AppFields>;
/** The fields that a form lists, by key. */
export type SettingKey = { [K in keyof AppFields & string]: AppFields[K] extends { readonly section: string } ? K : never }[keyof AppFields & string];
export type AppSetting = AppFields[SettingKey];

const settingKeys = Object.keys(fields).filter((key): key is SettingKey => 'section' in fields[key as keyof AppFields]);
/** The sections of the settings dialog. The Export dialog lists its own. */
export const sections = ([
  { id: 'appearance', label: 'Appearance', icon: 'theme' },
  { id: 'network', label: 'Network', icon: 'network' },
  { id: 'interaction', label: 'Interaction', icon: 'pointer' },
] as const satisfies readonly { id: Setting['section']; label: string; icon: IconName }[]).map(section =>
  ({ ...section, keys: settingKeys.filter(key => fields[key].section === section.id) }));

const { styles } = fields;
/** What a site sets of its views, under what each browser's user does. */
export const rendererSchema = z.strictObject({
  budget: z.strictObject({ bytes: z.int().positive().exactOptional(), uploadPerFrame: z.int().positive().exactOptional(),
    tiles: z.int().positive().exactOptional(), drawPerFrame: z.int().positive().exactOptional() }).exactOptional(),
  deadlineMs: z.int().min(1).max(2147483647).exactOptional(),
  results: z.strictObject({ packetBytes: z.int().min(32).max(8 << 20).exactOptional(), pendingBytes: z.int().min(1).exactOptional() }).exactOptional(),
  preferences: z.strictObject({ styles: styles.schema, ...Object.fromEntries(settingKeys.map(key => [key, fields[key].schema])) }).partial().exactOptional() as unknown as z.ZodExactOptional<z.ZodType<Partial<Values<AppFields>>>>,
  geography: geographySchema.exactOptional(), network: networkSchema.exactOptional(), plot: monitorFields.plot.schema.exactOptional(),
});
export type SiteRenderer = z.infer<typeof rendererSchema>;

/** The values a site gives the fields. */
export const siteValues = ({ network, plot, preferences }: SiteRenderer): Partial<Values<AppFields>> =>
  ({ ...network && siteSettings(network), ...plot && { plot }, ...preferences });
