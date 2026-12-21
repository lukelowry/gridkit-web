<script lang="ts">
  import { traceColors, type RunSession } from 'workspace';
  import { getSession, getWorkspace } from '../context.js';
  import MappingSection from '../network/mappings/MappingSection.svelte';
  import SubmenuRow from '../ui/SubmenuRow.svelte';

  let { run }: { run: RunSession } = $props();
  const { preferences } = getWorkspace(), session = getSession();
  const monitor = $derived(session.monitor);
  const colors = $derived([Object.entries(traceColors).map(([key, label]) => ({
    label, checked: !run.trace.color && monitor.colorBy === key,
    run: () => { preferences.setPlot({ ...preferences.plot, colorBy: key }); run.trace.selectColor(null); },
  })), ...run.trace.choices('color')]);
</script>

<MappingSection title="Trace mappings">
  {#each ['y', 'x'] as const as axis (axis)}
    {@const q = run.trace.axes[axis]}
    <SubmenuRow label={'Trace ' + axis.toUpperCase()} data-picker-choice disabled={!run.quantities.length} groups={run.trace.choices(axis)}>
      <span class="c-action__label">{axis.toUpperCase()}</span><small class="c-action__detail">{q ? run.trace.label(q) : 'Time'}</small>
    </SubmenuRow>
  {/each}
  <SubmenuRow label="Trace color" data-picker-choice groups={colors}>
    <span class="c-action__label">Color</span><small class="c-action__detail">{run.trace.color ? run.trace.label(run.trace.color) : traceColors[monitor.colorBy]}</small>
  </SubmenuRow>
</MappingSection>
