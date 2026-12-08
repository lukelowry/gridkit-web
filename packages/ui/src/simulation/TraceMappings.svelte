<script lang="ts">
  import { traceColors, type MonitorOptions } from './plot.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import type { RunSession } from './run.svelte.js';
  import type { Quantity } from './channels.js';
  import { sampledField } from '../domain/signals.js';
  import { signalChoices } from '../mappings/signal-choices.js';
  import type { Command } from '../ui/menu.js';
  import MappingSection from '../mappings/MappingSection.svelte';
  import SubmenuRow from '../ui/SubmenuRow.svelte';

  let { monitor, preferences, run, previous }: { monitor: MonitorOptions; preferences: PreferencesState;
    run: RunSession; previous: boolean } = $props();
  function choice(axis: 'x' | 'y', quantity: Quantity): Omit<Command, 'label'> {
    const choice = { description: quantity.label,
      ...(run.quantities.some(other => other !== quantity && other.output === quantity.output) && { detail: [quantity.scope, quantity.unit].filter(Boolean).join(', ') }),
      disabled: !run.canMap(axis, quantity), checked: quantity.key === run.axes[axis]?.key, run: () => run.select(axis, quantity.key) };
    if (!run.needsDerivation(quantity)) return choice;
    const busy = run.derivation === 'deriving';
    return { ...choice, icon: 'refresh', disabled: choice.disabled || run.busy, busy,
      description: busy ? 'Computing' : run.busy ? 'Computed once the run ends' : 'Compute' };
  }
  function groups(axis: 'x' | 'y') {
    const time = { label: 'Time', checked: !run.axes[axis], run: () => run.select(axis, null) };
    return [[time], ...signalChoices(run.quantities, q => sampledField(q.output), q => choice(axis, q))];
  }
</script>

<MappingSection title="Trace Mappings">
  {#each ['x', 'y'] as const as axis (axis)}
    <SubmenuRow label={'Trace ' + axis.toUpperCase()} data-picker-choice disabled={previous || !run.quantities.length} groups={groups(axis)}>
      <span class="c-action__label">{axis.toUpperCase()}</span><small class="c-action__detail">{run.axes[axis]?.output ?? 'Time'}</small>
    </SubmenuRow>
  {/each}
  <SubmenuRow label="Trace color" data-picker-choice groups={[Object.entries(traceColors).map(([key, label]) => ({
    label, checked: monitor.colorBy === key, run: () => preferences.setPlot({ ...preferences.plot, colorBy: key }),
  }))]}>
    <span class="c-action__label">Color</span><small class="c-action__detail">{traceColors[monitor.colorBy]}</small>
  </SubmenuRow>
</MappingSection>
