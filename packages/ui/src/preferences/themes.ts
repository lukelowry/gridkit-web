import type { MarkOptions } from '../mappings/resolve.js';
import type { Preferences } from './definitions.js';

/** Values for Settings › Network and the marks' styles. Choosing a theme writes them, and each stays its own setting. */
export interface NetworkTheme { readonly preferences: Partial<Preferences>; readonly styles: MarkOptions }

const night = '#0b0f14', dim = '#1b2633', steel = '#2c4a6b', amber = '#e8953a', gold = '#ffd27a', white = '#fff7ea', ice = '#8fd8ff';
export const networkThemes = {
  Default: { preferences: {}, styles: {} },
  // A dark ground under a dim web of branches alone, each circuit one hairline: what holds still sinks into it, and a change
  // glows amber to white by how far it went, pulsing with the ground's comets. A value either side of its middle runs cold one
  // way and hot the other. An opened line goes cold between its open breakers.
  Lightning: {
    preferences: {
      networkGrid: false, networkOcean: false, parallelBranches: 'overlap',
      networkBackground: night, networkLandColor: night, networkMapColor: '#7fa6cc26', networkTextColor: '#c9d4dc',
      flowSpacing: 72, flowLength: 20, flowWidth: 2, outOfServiceColor: ice,
      sequentialPalette: [dim, steel, amber, gold, white],
      divergingPalette: [ice, steel, dim, amber, gold],
      changeColor: 'magnitude',
      networkContrast: 1,
    },
    styles: { branches: { glow: { radius: 3, opacity: 0.3 } }, buses: { visible: false } },
  },
} satisfies Record<string, NetworkTheme>;
export type NetworkThemeName = keyof typeof networkThemes;
