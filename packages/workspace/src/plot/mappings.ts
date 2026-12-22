import type { Colormap } from 'latkit';
import type { Basis } from 'solver';
import { fieldOf, measureOf, measureUnit, deviates } from '../domain/measure.js';
import { sampledField } from '../domain/signals.js';
import { signalChoices } from '../domain/signal-choices.js';
import type { MappingGroup, MappingRow } from '../domain/mappings.js';
import { extentOf, linearCurve } from '../network/curve.js';
import type { Encoding } from '../network/encoding.js';
import type { PreferencesState } from '../preferences/state.svelte.js';
import type { Quantity } from '../simulation/channels.js';
import type { CaseSession } from '../case/session.svelte.js';
import { traceColor, traceColors, traceColorSource, traceScaleKey } from './plot.js';

/** The recording owns the axes and channels. Editing a scale never changes the study's monitor selection. */
export function monitorGroup(session: CaseSession, preferences: PreferencesState, firstColor: string): MappingGroup {
  const { monitor, simulation: { run } } = session;
  const trace = run?.trace, quantities = run?.quantities ?? [];
  const x = trace?.axes.x ?? null;
  const source = traceColorSource(monitor.colorBy, x, trace?.axes.y ?? null, trace?.color ?? null, trace?.basis ?? 'value');
  const label = (id: string) => {
    const q = quantities.find(q => q.key === id);
    return q && trace ? trace.label(q) : traceColors[id as keyof typeof traceColors];
  };
  function row(path: 'x' | 'color', quantity: Quantity | null, basis: Basis): MappingRow {
    const axis = path === 'x', name = axis ? 'X' : 'Color', unmapped = axis ? 'time' : 'series';
    const selected = axis ? x?.key ?? unmapped : trace?.color?.key ?? monitor.colorBy;
    const key = traceScaleKey(quantity, basis);
    const input = quantity ?? (axis || source ? 'time' : 'series');
    const field = quantity ? fieldOf({ output: sampledField(quantity.output), basis }) : key;
    const encoding: Extract<Encoding, { kind: 'scale' | 'colormap' }> = axis
      ? { kind: 'scale', field, magnitude: false, curve: linearCurve([0, 1], monitor.xRange?.[key] ?? 'all', null) }
      : { kind: 'colormap', field, magnitude: false, ...traceColor(monitor, firstColor, source) };
    function choose(id: string) {
      const q = quantities.find(q => q.key === id);
      if (id === selected || !q && !Object.hasOwn(traceColors, id)) return;
      if (axis) trace?.selectAxes({ x: q ?? null });
      else if (q) trace?.selectColor(q);
      else {
        preferences.setPlot({ ...preferences.plot, colorBy: id as keyof typeof traceColors });
        trace?.selectColor(null);
      }
    }
    return {
      key: 'monitor/' + path, path, name, label: axis ? 'Monitor X' : 'Monitor color', source: input, range: [0, 1],
      reads: [{ output: selected, basis }], nextRun: [], signalLabel: label,
      scale: { encoding, measure: measureOf(field), info: undefined, recorded: quantity?.output ?? null,
        unit: quantity ? measureUnit(quantity.unit, basis) : input === 'time' ? 's' : '',
        signed: !!quantity && deviates({ output: quantity.output, basis }), constraint: 'fraction' },
      choices() {
        const builtins = axis ? ['time'] : Object.keys(traceColors);
        const plot = { label: 'Plot', items: builtins.map(id => ({ id, label: label(id) })) };
        if (!trace || !quantities.length) {
          // The study only supplies names until a recording exists. Never create channels for a menu.
          return [plot, ...session.monitors.map(({ scope, signals }) => ({ label: scope,
            items: signals.map(({ name, unit }) => ({ id: scope + '/' + name, label: name, unit,
              disabled: true, description: 'Available after recording this signal' })),
          }))];
        }
        return [plot, ...signalChoices(quantities, q => sampledField(q.output), q => ({
          id: q.key, label: trace.label(q), unit: q.unit, description: q.label,
          disabled: axis ? !trace.canMap({ x: q }) : !trace.canColor(q),
        }))];
      },
      choose,
      remove: selected === unmapped ? null : () => choose(unmapped),
      set(next) {
        if (next.kind === 'scale') {
          session.setPlotRange('xRange', key, next.curve.domain === 'fixed' ? extentOf(next.curve) : null);
        } else if (next.kind === 'colormap') {
          const { colormap, curve } = next;
          if (!source) preferences.setPlot({ ...preferences.plot, palette: colormap as Colormap });
          else preferences.setPlot({ ...preferences.plot, colors: { ...monitor.colors, [key]: { colormap, curve } } });
        }
      },
    };
  }
  return { id: 'monitor', name: 'Monitor', rows: [row('x', x, 'value'), row('color', source?.quantity ?? null, source?.basis ?? 'value')] };
}
