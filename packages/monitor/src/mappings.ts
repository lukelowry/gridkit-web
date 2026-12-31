import { grouped, measureUnit, sampledField } from 'case';
import { checkMapping, extentOf, linearCurve, time, type MappingRow, type Property, type SignalValues } from 'mapping';
import type { Quantity, RunSession } from 'run';
import type { Monitor } from './monitor.svelte.js';
import { traceColors, type MonitorOptions } from './options.js';
import { canColor, colorMapping, colorScale, quantityLabel, scaleField, scaleKey, traced, type Scale } from './trace.js';

/** The outputs of a class that the next run is to record. */
export interface PlannedOutputs { readonly scope: string; readonly outputs: readonly string[] }

const across: Property = { path: 'x', title: 'X', control: 'number', range: [0, 1], takes: () => true };
const color: Property = { path: 'color', title: 'Color', control: 'color', range: [0, 1], takes: () => true };

/** What `run` recorded of `quantity`, or its times without one. */
export const valuesOf = (run: RunSession | null, quantity: Quantity | null): SignalValues => ({
  baseHz: run?.request.document.details.baseHz ?? 0,
  extent: async (of, signal) => !run ? null : quantity ? run.extent(quantity, of, signal) : run.timeline,
  watch(of, signal, update, failed) {
    if (quantity) run?.watch(quantity, of, signal, update, failed); else update(run?.timeline ?? null);
  },
  examples: async () => [],
});

/**
 * The monitor's rows of the mappings panel. They edit the trace and how it is drawn, never what a run records: outputs of the next
 * run are only named until it has recorded them.
 */
export function mappingRows(monitor: Monitor, { planned, first, values }: {
  planned: () => readonly PlannedOutputs[]; first: string; values: { readonly x: SignalValues; readonly color: SignalValues };
}): MappingRow[] {
  const { trace, options, quantities } = monitor;
  const find = (id: string) => quantities.find(({ key }) => key === id);
  const signalLabel = (id: string) => {
    const quantity = find(id);
    return quantity ? quantityLabel(quantities, quantity) : traceColors[id as MonitorOptions['colorBy']];
  };
  /** What both rows say of what they read: `chosen` of `builtin`, or a quantity that `takes`, by `scale`. */
  const row = (chosen: string, scale: Scale | null, builtin: readonly string[], takes: (quantity: Quantity) => boolean) => ({
    reads: [{ output: chosen, basis: scale?.basis ?? 'value' }], nextRun: [], extents: { all: 'Whole simulation' }, signalLabel,
    unit: !scale ? '' : scale.quantity ? measureUnit(scale.quantity.unit, scale.basis) : 's',
    choices: () => [{ label: 'Plot', items: builtin.map(id => ({ id, label: signalLabel(id) })) }, ...quantities.length
      ? grouped(quantities, ({ output }) => sampledField(output), quantity => ({
        id: quantity.key, label: quantityLabel(quantities, quantity), description: quantity.label, disabled: !takes(quantity) }))
      : planned().map(({ scope, outputs }) => ({ label: scope, items: outputs.map(output => ({
        id: scope + '/' + output, label: output, disabled: true, description: 'Available after recording this signal' })) }))],
  });
  const x: Scale = { quantity: trace.x, basis: 'value' }, colored = colorScale(trace, options.colorBy);
  const chooseX = (id: string) => monitor.select({ x: find(id) ?? null });
  function chooseColor(id: string) {
    const quantity = find(id) ?? null;
    if (!quantity) monitor.configure({ colorBy: id as MonitorOptions['colorBy'] });
    monitor.select({ color: quantity });
  }
  return [{
    ...row(trace.x?.key ?? time, x, [time], x => !!traced(trace, { x })),
    key: 'monitor/x', property: across, name: 'X', label: 'Monitor X', values: values.x,
    mapping: { kind: 'scale', field: scaleField(x), magnitude: false, curve: linearCurve([0, 1], monitor.limits('x') ?? 'all', null) },
    choose: chooseX, remove: trace.x && (() => chooseX(time)),
    set(mapping) { if (mapping.kind === 'scale') monitor.limit('x', mapping.curve.domain === 'fixed' ? extentOf(mapping.curve) : null); },
  }, {
    ...row(trace.color?.key ?? options.colorBy, colored, Object.keys(traceColors), quantity => canColor(trace, quantity)),
    key: 'monitor/color', property: color, name: 'Color', label: 'Monitor color', values: values.color,
    mapping: colorMapping(colored, options, first),
    choose: chooseColor, remove: trace.color || options.colorBy !== 'series' ? () => chooseColor('series') : null,
    set(mapping) {
      checkMapping(mapping, undefined);
      if (mapping.kind === 'series') monitor.configure({ palette: mapping.palette });
      else if (mapping.kind === 'colormap' && colored)
        monitor.configure({ colors: { ...options.colors, [scaleKey(colored)]: { colormap: mapping.palette, curve: mapping.curve } } });
    },
  }];
}
