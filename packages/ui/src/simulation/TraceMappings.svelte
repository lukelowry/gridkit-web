<script lang="ts">
  import { traceColors, type MonitorOptions } from './plot.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import type { RunSession } from './run.svelte.js';
  import type { Quantity } from './channels.js';
  import SubmenuRow from '../ui/SubmenuRow.svelte';

  let { monitor, preferences, run, scopes, previous, pending }: { monitor: MonitorOptions; preferences: PreferencesState;
    run: RunSession; scopes: readonly string[]; previous: boolean; pending: (q: Quantity) => boolean } = $props();
</script>

<div class="c-choice-group" role="group" aria-label="Traces">
  <p class="c-choice-label">Traces</p>
  <SubmenuRow label="Trace value" data-picker-choice disabled={previous || !run.quantities.length}
    groups={scopes.map(scope => ({ label: scope, items: run.quantities.filter(q => q.scope === scope).map(q => ({
      label: q.label, checked: q.key === run.quantity?.key, disabled: pending(q) && run.busy, run: () => run.select(q.key),
    })) }))}>
    <span class="c-action__label">Value</span><small class="c-action__detail">{run.quantity?.label}</small>
  </SubmenuRow>
  <SubmenuRow label="Trace color" data-picker-choice groups={[Object.entries(traceColors).map(([key, label]) => ({
    label, checked: monitor.colorBy === key, run: () => preferences.setPlot({ ...preferences.plot, colorBy: key }),
  }))]}>
    <span class="c-action__label">Color</span><small class="c-action__detail">{traceColors[monitor.colorBy]}</small>
  </SubmenuRow>
</div>
