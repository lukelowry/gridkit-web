import { measureUnit } from 'case';
import { checkMapping, time, type EditedMapping, type Mapping, type Property, type SignalValues } from 'mapping';
import { isRecorded, type Recordable, type RunSession } from 'run';
import type { Monitor } from './monitor.svelte.js';
import { colorMapping, colorScale, outputLabel, scaleKey } from './trace.js';

const color: Property = { path: 'color', title: 'Color', control: 'color', range: [0, 1], takes: () => true };

/** What `run` recorded of `output`, or its times without one. */
export const valuesOf = (run: RunSession | null, output: Recordable | null): SignalValues => {
  const recorded = output && isRecorded(output) ? output : null, none = output && !recorded;
  return {
    baseHz: run?.request.document.details.baseHz ?? 0,
    extent: async (of, signal) => !run || none ? null : recorded ? run.extent(recorded, of, signal) : run.timeline,
    watch(of, signal, update, failed) {
      if (run && recorded) run.watch(recorded, of, signal, update, failed); else update(run && !none ? run.timeline : null);
    },
    examples: async () => [],
  };
};

/** The colors of the plot's lines, as the editor of a mapping changes them. `first` is that of a line alone. */
export interface Coloring { readonly row: EditedMapping; readonly mapping: Extract<Mapping, { kind: 'series' | 'colormap' }> }
export function coloringOf(monitor: Monitor, values: SignalValues, first: string): Coloring {
  const { trace, options, outputs } = monitor, scale = colorScale(trace, options.colorBy), mapping = colorMapping(scale, options, first);
  return { mapping, row: {
    property: color, label: 'Plot color', values, extents: { all: 'Whole simulation' },
    reads: scale ? [{ output: scale.quantity?.key ?? time, basis: scale.basis }] : [],
    signalLabel: () => scale?.quantity ? outputLabel(outputs, scale.quantity, scale.basis) : 'Time',
    unit: !scale ? '' : scale.quantity ? measureUnit(scale.quantity.unit, scale.basis) : 's',
    set(mapping) {
      checkMapping(mapping, undefined);
      if (mapping.kind === 'series') monitor.configure({ palette: mapping.palette });
      else if (mapping.kind === 'colormap' && scale)
        monitor.configure({ colors: { ...options.colors, [scaleKey(scale)]: { colormap: mapping.palette, curve: mapping.curve } } });
    },
  } };
}
