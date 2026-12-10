<script lang="ts">
  import { traceColors, type MonitorOptions } from './plot.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import type { RunSession } from './run.svelte.js';
  import { traceChoices } from './trace-choices.js';
  import MappingSection from '../mappings/MappingSection.svelte';
  import SubmenuRow from '../ui/SubmenuRow.svelte';

  let { monitor, preferences, run, previous }: { monitor: MonitorOptions; preferences: PreferencesState;
    run: RunSession; previous: boolean } = $props();
  const colors = $derived([Object.entries(traceColors).map(([key, label]) => ({
    label, checked: !run.trace.color && monitor.colorBy === key,
    run: () => { preferences.setPlot({ ...preferences.plot, colorBy: key }); run.trace.selectColor(null); },
  })), ...traceChoices(run, 'color')]);
</script>

<MappingSection title="Trace Mappings">
  {#each ['y', 'x'] as const as axis (axis)}
    <SubmenuRow label={'Trace ' + axis.toUpperCase()} data-picker-choice disabled={previous || !run.quantities.length} groups={traceChoices(run, axis)}>
      <span class="c-action__label">{axis.toUpperCase()}</span><small class="c-action__detail">{run.trace.axes[axis]?.output ?? (axis === 'x' ? 'Time' : '')}</small>
    </SubmenuRow>
  {/each}
  <SubmenuRow label="Trace color" data-picker-choice disabled={previous} groups={colors}>
    <span class="c-action__label">Color</span><small class="c-action__detail">{run.trace.color?.output ?? traceColors[monitor.colorBy]}</small>
  </SubmenuRow>
</MappingSection>
