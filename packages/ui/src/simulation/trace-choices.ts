import { sampledField } from '../domain/signals.js';
import { signalChoices } from '../mappings/signal-choices.js';
import type { Quantity } from './channels.js';
import type { RunSession } from './run.svelte.js';

type Target = 'x' | 'y' | 'color' | 'timeSeries';

/** The title sets both axes together. The axis and color menus edit their individual mappings. */
export function traceChoices(run: RunSession, target: Target) {
  const axisChange = (q: Quantity | null) => target === 'timeSeries' ? { x: null, y: q } : target === 'x' ? { x: q } : { y: q };
  const selected = target === 'color' ? run.colorQuantity : target === 'timeSeries' ? (run.axes.x ? null : run.axes.y) : run.axes[target];
  const groups = signalChoices(run.quantities, q => sampledField(q.output), q => ({
    description: target === 'color' && !run.supportsSignalColor ? 'Available without bands' : q.label,
    ...run.quantities.some(other => other !== q && other.output === q.output) && { detail: [q.scope, q.unit].filter(Boolean).join(', ') },
    checked: q === selected,
    disabled: target === 'color' ? !run.canColor(q) : !run.canMap(axisChange(q)),
    run: () => target === 'color' ? run.selectColor(q) : run.selectAxes(axisChange(q)),
  }));
  // Time runs only across the plot.
  if (target !== 'x') return groups;
  return [[{ label: 'Time', checked: !selected, run: () => run.selectAxes(axisChange(null)) }], ...groups];
}
