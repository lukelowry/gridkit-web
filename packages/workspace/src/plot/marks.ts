import { coordinate, field, type Expr, type Lines, type Mark } from 'latkit';
import { frequencyOffset } from '../domain/derived.js';
import type { Basis } from '../domain/measure.js';
import { measuredOutput } from '../simulation/sampled.js';
import { tablesOf, type Quantity } from '../simulation/channels.js';
import { bandField, colorDomain, traceColormap, traceColorSource, type PlotData, type Subplot, type MonitorOptions } from './plot.js';

export function plotMarks(plot: PlotData, subplot: Subplot, monitor: MonitorOptions, traceColor: string, highContrast: boolean, bounds: [number, number] | null): Mark[] {
  const { x, y: vertical, color: signal, basis, reference } = subplot;
  const source = plot.error ? null : traceColorSource(monitor.colorBy, x, vertical, signal, basis);
  const ramp = traceColormap(monitor, traceColor, source);
  const domain = colorDomain((source && monitor.colorScales?.[source.key]) ?? undefined, source?.time ? plot.timeline : bounds ?? undefined);
  // A colormap colors each sample: time by each sample's own, a value by its own, blended between samples.
  const colorOf = (value: Expr | null) => !source ? { colormap: ramp, value: '$series' } : value ? { colormap: ramp, value, ...domain } : null;
  const stroke = { width: highContrast ? Math.max(2.5, monitor.width) : monitor.width, ...monitor.glow && { glow: monitor.glow } };
  const offset = !plot.error && vertical && basis === 'value' ? frequencyOffset(vertical.output, plot.baseHz) : 0;
  if (subplot.groups) {
    // A group's band is a field of its table for the measure shown, as the run's results worker measured it.
    const band = (part: Parameters<typeof bandField>[0]) => bandField(part, basis, reference);
    const shifted = (name: string) => offset ? field(name).add(offset) : field(name);
    const mean = shifted(band('mean')), greatest = shifted(band('greatest'));
    const lines = (trace: Expr): Lines => ({ lines: subplot.source.table(subplot.tables[0]!), trace, interpolation: monitor.interpolation,
      color: colorOf(source?.time ? coordinate() : trace), ...stroke });
    const edge = stroke.width * 0.5;
    return [{ ...lines(greatest), width: edge, name: subplot.source.name + '/greatest', fill: band('least') },
      { ...lines(shifted(band('least'))), width: edge, name: subplot.source.name + '/least' }, { ...lines(mean), name: subplot.source.name + '/mean' }];
  }
  // Each element is a row of its case table: its output as recorded, measured from its value at the reference beside it.
  const colored = signal && tablesOf(signal);
  return subplot.tables.flatMap((table): Mark[] => {
    const read = (q: Quantity, measure: Basis) => measuredOutput({ output: q.output, basis: measure }, { table, baseHz: plot.baseHz, data: subplot.source.name }, 'plot');
    const y = plot.error ? field('error') : vertical ? read(vertical, basis) : coordinate(), across = x && read(x, 'value');
    // A table that records none of the color quantity draws its lines in the theme's color.
    const color = colorOf(signal ? colored!.includes(table) ? read(signal, 'value') : null
      : source?.time ? coordinate() : across && monitor.colorBy === 'x' ? across : y);
    // A baseline fill reaches zero of a value. latkit draws a fill at its trace's offset, so a change or a percent, measured from
    // each row's own reference, has none.
    if (!across) return [{ lines: subplot.source.table(table), trace: y, interpolation: monitor.interpolation, color, ...stroke,
      ...subplot.canFillToZero && monitor.fillToZero && { fill: -offset } } satisfies Lines];
    if (!vertical) return [{ lines: subplot.source.table(table), trace: [across, y], color, ...stroke } satisfies Lines];
    // A line of `[x, y]` runs straight through every sample; a vertex marks where each element is at the time shown.
    return [{ lines: subplot.source.table(table), trace: [across, y], color, ...stroke } satisfies Lines,
      { vertices: subplot.source.table(table), position: [across, y], color, radius: 3.5 }];
  });
}
