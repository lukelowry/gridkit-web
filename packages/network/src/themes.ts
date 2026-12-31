import { equal } from 'formats';
import type { NetworkPreferences, NetworkSettings } from './fields.js';
import { markNames } from './marks.js';
import { restyled, type Styles } from './styles.js';

/** Settings and styles to choose together. Each stays its own setting, to change by itself. */
interface NetworkTheme { readonly settings: Partial<Omit<NetworkSettings, 'styles'>>; readonly styles: Styles }

const night = '#0b0f14', dim = '#1b2633', steel = '#2c4a6b', amber = '#e8953a', gold = '#ffd27a', white = '#fff7ea', ice = '#8fd8ff';
export const networkThemes = {
  Default: { settings: {}, styles: {} },
  // A dark ground under a dim web of branches alone, each circuit one hairline: what holds still sinks into it, and a change
  // glows amber to white by how far it went, pulsing with the ground's comets. A value either side of its middle runs cold one
  // way and hot the other. An opened line goes cold.
  Lightning: {
    settings: {
      networkGrid: false, networkOcean: false, parallelBranches: 'overlap',
      networkBackground: night, networkLandColor: night, networkMapColor: '#7fa6cc26', networkTextColor: '#c9d4dc',
      flowSpacing: 72, flowLength: 20, flowWidth: 2, outOfServiceColor: ice,
      sequentialPalette: [dim, steel, amber, gold, white], divergingPalette: [ice, steel, dim, amber, gold],
      changeColor: 'magnitude', networkContrast: 1,
    },
    styles: { branches: { glow: { radius: 3, opacity: 0.3 } }, buses: { visible: false } },
  },
} as const satisfies Record<string, NetworkTheme>;
export type NetworkThemeName = keyof typeof networkThemes;

const themes: Readonly<Record<string, NetworkTheme>> = networkThemes, names = Object.keys(networkThemes) as NetworkThemeName[];
/** The keys any theme gives a value of `part`. */
const keysOf = (part: (theme: NetworkTheme) => object | undefined) => [...new Set(Object.values(themes).flatMap(theme => Object.keys(part(theme) ?? {})))];
const settingKeys = keysOf(theme => theme.settings) as (keyof NetworkTheme['settings'])[];

/** What choosing a theme writes: its own values, and the site's for the rest of what any theme writes, so nothing of another lingers. */
function valuesOf({ base, value }: NetworkPreferences, theme: NetworkTheme): Partial<NetworkSettings> {
  const styles = markNames.reduce((styles, mark) => {
    const given = base.styles[mark] as Record<string, unknown> | undefined, keys = keysOf(theme => theme.styles[mark]);
    return restyled(styles, mark, { ...Object.fromEntries(keys.map(key => [key, given?.[key]])), ...theme.styles[mark] });
  }, value.styles);
  return { ...Object.fromEntries(settingKeys.map(key => [key, base[key]])), ...theme.settings, styles };
}
export function applyTheme(preferences: NetworkPreferences, name: NetworkThemeName) { preferences.set(valuesOf(preferences, networkThemes[name])); }
/** The theme whose every setting and style holds. Changing any of them leaves none. */
export const themeOf = (preferences: NetworkPreferences) => names.find(name =>
  Object.entries(valuesOf(preferences, networkThemes[name])).every(([key, value]) => equal(value, preferences.value[key as keyof NetworkSettings])));
