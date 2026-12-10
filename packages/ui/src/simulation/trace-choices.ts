import { sampledField } from '../domain/signals.js';
import { signalChoices } from '../mappings/signal-choices.js';
import type { Quantity } from './channels.js';
import type { RunSession } from './run.svelte.js';

type Target = 'x' | 'y' | 'color' | 'timeSeries';

/** The title sets both axes together. The axis and color menus edit their individual mappings. */
export function traceChoices(run: RunSession, target: Target) {
  const axisChange = (q: Quantity | null) => target === 'timeSeries' ? { x: null, y: q } : target === 'x' ? { x: q } : { y: q };
  const selected = target === 'color' ? run.trace.color : target === 'timeSeries' ? (run.trace.axes.x ? null : run.trace.axes.y) : run.trace.axes[target];
  const groups = signalChoices(run.quantities, q => sampledField(q.output), q => ({
    description: q.label,
    ...run.quantities.some(other => other !== q && other.output === q.output) && { detail: [q.scope, q.unit].filter(Boolean).join(', ') },
    checked: q === selected,
    disabled: target === 'color' ? !run.trace.canColor(q) : !run.trace.canMap(axisChange(q)),
    run: () => target === 'color' ? run.trace.selectColor(q) : run.trace.selectAxes(axisChange(q)),
  }));
  // Time runs only across the plot.
  if (target !== 'x') return groups;
  return [[{ label: 'Time', checked: !selected, run: () => run.trace.selectAxes(axisChange(null)) }], ...groups];
}
