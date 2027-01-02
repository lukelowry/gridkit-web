import type { Spread } from 'case';
import type { Units } from 'latkit';
import type { Look } from 'mapping';
import type { Appearance } from 'preferences';
import { focusOf, isDark, legible, mergeTheme, rgbOf, type RendererSettings, type ThemeOptions } from 'renderer';
import type { NetworkSettings } from './fields.js';
import type { NetworkSite } from './site.js';

/** The page's tokens the network draws in, by what each colors. */
const tokens = {
  background: '--color-bg', vertex: '--color-primary-text', line: '--color-graph-line', text: '--color-text-1', grid: '--color-graph-grid',
  surface: '--color-surface-2', water: '--color-graph-water', hover: '--color-graph-hover', selected: '--color-graph-selection',
} as const;

/** What the network draws in: latkit's theme, what shared palettes are drawn in, and the colors latkit's theme has no place for. */
export interface NetworkLook extends Look { readonly theme: ThemeOptions; readonly ocean: string; readonly line: string }

/**
 * The page's theme and the network's settings under the site's own theme. Comets take the ground's color: every stroke they run along
 * is fitted to read on that ground, so each comet reads on its stroke at the stroke's own contrast, in any theme.
 */
export function networkLook(v: NetworkSettings & RendererSettings, appearance: Pick<Appearance, 'theme' | 'contrast' | 'colors'>, site: NetworkSite,
  { spacing }: Spread): NetworkLook {
  const colors = appearance.colors(tokens), high = appearance.contrast === 'high';
  const own = mergeTheme({
    base: appearance.theme, background: v.networkBackground || colors.background, contrast: v.networkContrast, missing: '#808080',
    vertex: { color: colors.vertex, radius: high ? 7 : 5, corner: v.blockCorner },
    edge: { color: null, width: high ? 2.5 : 1.5, halo: v.edgeHalo,
      parallel: v.parallelBranches === 'overlap' ? null : { gap: { units: spacing * v.parallelGap / 100 }, converge: v.parallelBranches } },
    flow: { spacing: v.flowSpacing, length: v.flowLength, width: v.flowWidth, ...v.flowColor && { color: v.flowColor } },
    line: { color: v.networkMapColor || colors.line, halo: v.lineHalo },
    grid: { color: v.networkGridColor || colors.grid, spacing: v.networkGridSpacing },
    text: { color: v.networkTextColor || colors.text, font: `${v.networkFont || 'IBM Plex Sans'}, system-ui, sans-serif`,
      size: v.networkFontSize, halo: v.networkLabelHalo },
    focus: focusOf(v, colors),
    earth: { ground: v.networkLandColor || colors.surface }, dash: v.dashPeriod,
  }, site.theme ?? {});
  const background = own.background!, theme = mergeTheme({ flow: { color: background } }, own);
  return {
    theme, background, contrast: Math.max(high ? 7 : 1, theme.contrast ?? v.networkContrast), dark: rgbOf(background) ? isDark(background) : theme.base === 'dark',
    sequential: v.sequentialPalette, diverging: v.divergingPalette, ocean: v.networkOceanColor || colors.water, line: colors.line,
  };
}

/**
 * Makes a color read on all that the case is drawn over: the view's background and the earth, whose ocean shows where a map fills its
 * land.
 */
export function readableOn({ background, theme, ocean, contrast }: NetworkLook, filled: boolean) {
  const grounds = [background, theme.earth?.ground, filled ? ocean : undefined].filter(color => color !== undefined);
  return (color: string) => legible([color], grounds, contrast)[0]!;
}
/** What a branch out of service draws in: its setting, or else the color of the map's lines, muted. */
export const outOfService = ({ outOfServiceColor }: NetworkSettings, look: NetworkLook, filled: boolean) =>
  outOfServiceColor || `rgba(${(rgbOf(readableOn(look, filled)(look.line)) ?? [128, 128, 128]).join(',')},0.7)`;

/** A size in the drawing's units, held between two in pixels. */
interface Fitted extends Units { readonly units: number; readonly atLeast: number; readonly atMost: number }
/**
 * How large buses and branches draw unless a mapping says: in the drawing's units, so that zoomed out a bus shrinks to stay a quarter of
 * a branch from the next, and lines with them, down to `least` or a third of a line. Neither goes past the theme's own size.
 */
export function fittedSizes({ spacing }: Spread, theme: ThemeOptions, least: number): { readonly radius?: Fitted; readonly width?: Fitted } {
  const radius = theme.vertex?.radius ?? 5, width = theme.edge?.width ?? 1.5;
  if (!spacing) return {};
  return {
    radius: { units: spacing / 4, atLeast: Math.min(least, radius), atMost: radius },
    width: { units: spacing * 3 / 40, atLeast: width / 3, atMost: width },
  };
}
