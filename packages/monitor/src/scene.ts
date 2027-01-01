import { leastSpan, measuredOutput, recordingName } from 'case';
import { coordinate, field, type Colormap, type Expr, type Lines, type Mark, type Scene } from 'latkit';
import { curvedPalette, drawn, extentOf, type Curve, type Look } from 'mapping';
import type { Appearance } from 'preferences';
import { controlsOf, focusOf, mergeTheme, resolveControls, type RendererSettings } from 'renderer';
import { stepsName, stepsTable } from 'run';
import { frequencyOffset, type TimeRange } from 'solver';
import type { MonitorOptions } from './options.js';
import { stepped, tableOfPlot, titlesOf, type Plot } from './plot.js';
import { colorMapping, colorScale, type Scale } from './trace.js';

/** The page's tokens a plot draws in, by what each colors. */
export const plotTokens = {
  background: '--color-surface-1', grid: '--color-graph-grid', text: '--color-text-1', ticks: '--color-text-3',
  hover: '--color-graph-hover', selected: '--color-graph-selection', trace: '--color-primary-text',
} as const;

/** What a plot looks like beside its own options. */
export interface PlotLook {
  readonly settings: RendererSettings;
  readonly appearance: Pick<Appearance, 'theme' | 'motion' | 'contrast' | 'colors'>;
  readonly palettes: Pick<Look, 'sequential' | 'diverging'>;
  readonly typography?: { readonly font: string; readonly size: number } | undefined;
}

/** The scene of `plot`; its axes alone without one. */
export function plotScene(plot: Plot | null, options: MonitorOptions, { settings, appearance, palettes, typography }: PlotLook): Scene {
  const { theme: base, motion } = appearance, palette = appearance.colors(plotTokens), minimum = appearance.contrast === 'high' ? 7 : 4.5;
  const theme = mergeTheme({ base, background: palette.background, grid: { color: palette.grid }, padding: 2,
    focus: focusOf(settings, palette), text: { color: palette.ticks, ...typography }, plot: { playhead: palette.text } }, options.theme ?? {});
  const controls = controlsOf(settings, motion), { ahead, grid } = options, titles = plot && titlesOf(plot);
  return {
    ease: 0, theme: { ...theme, contrast: Math.max(minimum, theme.contrast ?? minimum) },
    space: { plot: { ahead,
      x: { ...plot?.x && { minSpan: leastSpan({ output: plot.x.output, basis: 'value' }) }, ...options.x, label: titles?.x ?? null, grid },
      y: { ...plot?.y && !stepped(plot) && { minSpan: leastSpan({ output: plot.y.output, basis: plot.basis }) }, ...options.y, label: titles?.y ?? null, grid } } },
    marks: plot ? marksOf(plot, options, { palettes, first: palette.trace, thick: appearance.contrast === 'high' }) : [],
    // A click or playhead drag picks time. Other drags pan by default.
    controls: resolveControls({ ...controls, gestures: { ...controls.gestures, 'shift+primary': 'zoomBox' } }, options.controls, motion === 'reduce'),
  };
}

function marksOf(plot: Plot, options: MonitorOptions, { palettes, first, thick }: { palettes: PlotLook['palettes']; first: string; thick: boolean }): Mark[] {
  const { interpolation, glow } = options, stroke = { width: thick ? Math.max(2.5, options.width) : options.width, ...glow && { glow } };
  // IDA's steps are one line: each value holds from where its step starts until the next does.
  if (stepped(plot)) return [{ lines: [stepsName, stepsTable], trace: field(plot.y.column), interpolation: 'stepAfter', color: first, ...stroke } satisfies Lines];
  const { x, y, basis, band, baseHz } = plot, lines = [recordingName, tableOfPlot(plot)] as const;
  const offset = y && basis === 'value' ? frequencyOffset(y.output, baseHz) : 0;
  const scale = colorScale(plot, options.colorBy), mapping = colorMapping(scale, options, first);
  const map = drawn(mapping.palette, { ...palettes, dark: false });
  // A colormap colors each sample: time by each sample's own, a value by its own, blended between samples.
  const colorOf = (value: Expr): { colormap: Colormap; value: Expr | string } => mapping.kind === 'series' ? { colormap: map, value: '$series' }
    : { colormap: curvedPalette(map, mapping.curve), value: scale!.quantity ? value : coordinate(), ...colorDomain(mapping.curve, scale!.quantity ? null : plot.timeline) };
  if (band) {
    // The solver's worker reduced the measure shown. Only a nominal frequency remains to be added.
    const line = (name: keyof typeof band.fields, width: number): Lines => {
      const recorded = field(band.fields[name]), trace = offset ? recorded.add(offset) : recorded;
      return { lines, name, trace, interpolation, ...stroke, width, color: colorOf(trace) };
    };
    return [{ ...line('greatest', stroke.width / 2), fill: band.fields.least }, line('least', stroke.width / 2), line('mean', stroke.width)];
  }
  // Each element is a row of its case table: its output as recorded, measured from its value at the reference beside it.
  const read = ({ quantity, basis }: Scale) => quantity ? measuredOutput({ output: quantity.output, basis }, { table: quantity.scope, baseHz }, 'plot') : coordinate();
  const up = read({ quantity: y, basis }), color = colorOf(scale ? read(scale) : up);
  // A baseline fill reaches zero of a value. latkit draws a fill at its trace's offset, so a change or a percent, measured from
  // each row's own reference, has none.
  if (!x) return [{ lines, trace: up, interpolation, color, ...stroke, ...options.fillToZero && basis === 'value' && { fill: -offset } } satisfies Lines];
  const path: Lines = { lines, trace: [read({ quantity: x, basis: 'value' }), up], color, ...stroke };
  // A line of `[x, y]` runs straight through every sample; a vertex marks where each element is at the time shown.
  return y ? [path, { vertices: lines, position: [read({ quantity: x, basis: 'value' }), up], color, radius: 3.5 }] : [path];
}

/** The values a color's curve spans: its own limits, every value its signal takes, or in time the whole run while its first samples arrive. */
export function colorDomain(curve: Curve, timeline: TimeRange | null): { domain: 'all' | [number, number]; center?: number | null } {
  if (curve.domain === 'fixed') return { domain: [...extentOf(curve)] };
  if (!timeline) return { domain: 'all', center: curve.center };
  const [low, high] = timeline, pad = low === high ? Math.max(1, Math.abs(low)) * 1e-9 : 0;
  return { domain: [low - pad, high + pad] };
}
