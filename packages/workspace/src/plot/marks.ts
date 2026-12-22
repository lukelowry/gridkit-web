import { coordinate, field, type Colormap, type Expr, type Lines, type Mark } from 'latkit';
import { frequencyOffset, type Basis } from 'solver';
import { measuredOutput } from '../simulation/sampled.js';
import type { Quantity } from '../simulation/channels.js';
import { drawnColormap } from '../network/scales.js';
import { curvedPalette } from '../ramps.js';
import type { Preferences } from '../preferences/definitions.js';
import { bandNames, colorDomain, traceColor, traceColorSource, type PlotData, type MonitorOptions } from './plot.js';

export function plotMarks(plot: PlotData, monitor: MonitorOptions, { firstColor, highContrast, settings, colorHex }: {
  firstColor: string;
  highContrast: boolean;
  settings: Pick<Preferences, 'sequentialPalette' | 'divergingPalette'>;
  colorHex(css: string, alpha: boolean): string | null;
}): Mark[] {
  const { x, y: vertical, color: signal, basis, reference } = plot;
  const source = traceColorSource(monitor.colorBy, x, vertical, signal, basis);
  const { colormap, curve } = traceColor(monitor, firstColor, source);
  const map = drawnColormap(colormap, settings, false) as Colormap;
  const ramp = source ? curvedPalette(map, curve, colorHex) : map;
  const domain = colorDomain(curve, source && !source.quantity ? plot.timeline : undefined);
  // A colormap colors each sample: time by each sample's own, a value by its own, blended between samples.
  const colorOf = (value: Expr | null) => !source ? { colormap: ramp, value: '$series' } : value ? { colormap: ramp, value, ...domain } : null;
  const stroke = { width: highContrast ? Math.max(2.5, monitor.width) : monitor.width, ...monitor.glow && { glow: monitor.glow } };
  const offset = vertical && basis === 'value' ? frequencyOffset(vertical.output, plot.baseHz) : 0;
  const rows = [plot.source.name, plot.table] as const;
  if (plot.groups) {
    // A group's band is a field of its table for the measure shown, as the solver worker measured it.
    const band = bandNames(vertical!, basis, reference);
    const shifted = (name: string) => offset ? field(name).add(offset) : field(name);
    const mean = shifted(band.mean), greatest = shifted(band.greatest);
    const lines = (trace: Expr): Lines => ({ lines: rows, trace, interpolation: monitor.interpolation,
      color: colorOf(source && !source.quantity ? coordinate() : trace), ...stroke });
    const edge = stroke.width * 0.5;
    return [{ ...lines(greatest), width: edge, name: plot.source.name + '/greatest', fill: band.least },
      { ...lines(shifted(band.least)), width: edge, name: plot.source.name + '/least' }, { ...lines(mean), name: plot.source.name + '/mean' }];
  }
  // Each element is a row of its case table: its output as recorded, measured from its value at the reference beside it.
  const { table } = plot;
  const read = (q: Quantity, measure: Basis) => measuredOutput({ output: q.output, basis: measure }, { table, baseHz: plot.baseHz }, 'plot');
  const y = vertical ? read(vertical, basis) : coordinate(), across = x && read(x, 'value');
  const color = colorOf(signal ? read(signal, 'value')
    : source && !source.quantity ? coordinate() : across && monitor.colorBy === 'x' ? across : y);
  // A baseline fill reaches zero of a value. latkit draws a fill at its trace's offset, so a change or a percent, measured from
  // each row's own reference, has none.
  if (!across) return [{ lines: rows, trace: y, interpolation: monitor.interpolation, color, ...stroke,
    ...plot.canFillToZero && monitor.fillToZero && { fill: -offset } } satisfies Lines];
  if (!vertical) return [{ lines: rows, trace: [across, y], color, ...stroke } satisfies Lines];
  // A line of `[x, y]` runs straight through every sample; a vertex marks where each element is at the time shown.
  return [{ lines: rows, trace: [across, y], color, ...stroke } satisfies Lines,
    { vertices: rows, position: [across, y], color, radius: 3.5 }];
}
