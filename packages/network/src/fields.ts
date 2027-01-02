import { paletteSetting } from 'mapping';
import { applies, settings, type Field, type Preferences, type Values } from 'preferences';
import type { rendererFields } from 'renderer';
import * as z from 'zod';
import { stylesSchema, type Styles } from './styles.js';

const { bool, num, length, choice, color, text, only } = settings('network');

/** How the network draws, as its user sets it. */
export const networkFields = {
  /** The earth or the drawing's plane. A case that places no bus on the earth has only its drawing. */
  coordinates: { schema: z.enum(['automatic', 'plane', 'earth']), initial: 'automatic' } as Field<'automatic' | 'plane' | 'earth'>,
  planeY: { schema: z.enum(['up', 'down']), initial: 'up' } as Field<'up' | 'down'>,
  styles: { schema: stylesSchema, initial: {} } as Field<Styles>,

  defaultProjection: choice('Layers', 'Projection', ['flat', 'tilt', 'globe'], 'flat'),
  geography: { section: 'network', group: 'Layers', label: 'Geography', kind: 'geography', schema: z.string().min(1), initial: 'states' } as const,
  networkOcean: bool('Layers', 'Ocean', true),
  networkGrid: bool('Layers', 'Grid', true),
  networkGridSpacing: only(num('Layers', 'Minimum grid spacing', 24, 4, 200, 1, 'px'), 'networkGrid', 'true'),
  networkAtmosphere: bool('Layers', 'Atmosphere', false),
  networkMinRadius: num('Geometry', 'Minimum bus radius', .5, 0, 10, .5, 'px'),
  edgeHalo: length('Geometry', 'Branch crossing halo', 0, 0, 32),
  lineHalo: length('Geometry', 'Line crossing halo', 0, 0, 32),
  blockCorner: length('Geometry', 'Block corner radius', 6, 0, 32),
  dashPeriod: length('Geometry', 'Dash length', 12, 1, 64),
  // Circuits between the same two buses run side by side and come together at each bus as chosen. The gap between them is a share of
  // how long the case's branches are, so it grows with the drawing as the view zooms in.
  parallelBranches: choice('Geometry', 'Parallel branches', ['fan', 'squeeze', 'straight', 'overlap'], 'fan', {
    fan: 'Fan in', squeeze: 'Squeeze', straight: 'Straight', overlap: 'Overlapped',
  }),
  parallelGap: only(num('Geometry', 'Parallel branch gap', 10, 0, 50, 1, '%'), 'parallelBranches', 'fan', 'squeeze', 'straight'),
  // Comets along the branches a flow is mapped for, each a head and a fading tail.
  flowSpacing: length('Flow', 'Comet spacing', 64, 8, 400),
  flowLength: length('Flow', 'Comet length', 24, 2, 200),
  flowWidth: length('Flow', 'Comet width', 4, 1, 16),
  // While results play, a row whose every mapped change stays within this share of its band draws at rest, without glow: a tenth,
  // as the plot's least range is of the same band.
  leastChange: num('Glow', 'Glow threshold', 10, 0, 100, 1, '%'),
  networkFont: text('Labels', 'Font'),
  networkFontSize: num('Labels', 'Text size', 12, 6, 32, 1, 'px'),
  networkLabelHalo: length('Labels', 'Label halo', 2, 0, 8),
  networkBackground: color('Colors', 'Background'),
  networkLandColor: color('Colors', 'Land'),
  networkMapColor: color('Colors', 'Map lines'),
  networkTextColor: color('Colors', 'Labels'),
  networkGridColor: only(color('Colors', 'Grid'), 'networkGrid', 'true'),
  networkOceanColor: only(color('Colors', 'Ocean'), 'networkOcean', 'true'),
  flowColor: color('Colors', 'Comets'),
  outOfServiceColor: color('Colors', 'Out of service'),
  // What a mapping reads through unless it chooses its own: a value low to high, a deviation or a voltage either way from its middle.
  sequentialPalette: paletteSetting('network', 'Colors', 'Sequential palette', 'viridis'),
  divergingPalette: paletteSetting('network', 'Colors', 'Diverging palette', 'rdbu'),
  // Signed changes take the diverging palette, and magnitudes the sequential one.
  changeColor: choice('Colors', 'Change color', ['signed', 'magnitude'], 'signed', { signed: 'Signed', magnitude: 'Magnitude' }),
  // The least contrast each mapped color keeps with the ground it draws on; high contrast keeps at least 7.
  networkContrast: num('Colors', 'Least contrast', 4.5, 1, 7, .5),
};
type NetworkFields = typeof networkFields;
export type NetworkSettings = Values<NetworkFields>;
/** What a page's preferences hold for the network: its own fields, and those of every view latkit draws. */
export type NetworkPreferences = Preferences<NetworkFields & typeof rendererFields>;
type Colored<Fields> = { [K in keyof Fields]: Fields[K] extends { readonly kind: 'color' } ? K : never }[keyof Fields];
/** The settings that are each one color. */
export type ColorSetting = Colored<NetworkFields & typeof rendererFields>;

/** Whether a case is drawn on the earth, where it is `geographic`. */
export const onEarth = ({ coordinates }: Pick<NetworkSettings, 'coordinates'>, geographic: boolean) => geographic && coordinates !== 'plane';

/** Whether `key` changes anything while the rest of the settings hold: drawn on the `earth` or not, over a map that is `filled` or only lines. */
export function networkApplies(key: keyof NetworkFields, values: NetworkSettings, { earth, filled }: { earth: boolean; filled: boolean }) {
  if (key === 'coordinates' || key === 'styles') return true;
  if (key === 'planeY') return values.coordinates === 'plane';
  if (key === 'geography' || key === 'networkAtmosphere') return earth;
  if ((key === 'networkOcean' || key === 'networkOceanColor') && !(earth && filled)) return false;
  return applies(networkFields[key], values);
}
