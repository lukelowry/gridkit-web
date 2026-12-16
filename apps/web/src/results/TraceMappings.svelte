<script lang="ts">
  import { signalLabel, traceColors, type RunSession } from '@gridkit/workspace';
  import { getSession, getWorkspace } from '../context.js';
  import MappingSection from '../network/mappings/MappingSection.svelte';
  import SubmenuRow from '../ui/SubmenuRow.svelte';

  let { run, previous }: { run: RunSession; previous: boolean } = $props();
  const { preferences } = getWorkspace(), session = getSession();
  const monitor = $derived(session.monitor);
  const colors = $derived([Object.entries(traceColors).map(([key, label]) => ({
    label, checked: !run.trace.color && monitor.colorBy === key,
    run: () => { preferences.setPlot({ ...preferences.plot, colorBy: key }); run.trace.selectColor(null); },
  })), ...run.trace.choices('color')]);
</script>

<MappingSection title="Trace Mappings">
  {#each ['y', 'x'] as const as axis (axis)}
    <SubmenuRow label={'Trace ' + axis.toUpperCase()} data-picker-choice disabled={previous || !run.quantities.length} groups={run.trace.choices(axis)}>
      <span class="c-action__label">{axis.toUpperCase()}</span><small class="c-action__detail">{signalLabel(run.trace.axes[axis]?.output ?? 'Time')}</small>
    </SubmenuRow>
  {/each}
  <SubmenuRow label="Trace color" data-picker-choice disabled={previous} groups={colors}>
    <span class="c-action__label">Color</span><small class="c-action__detail">{run.trace.color ? signalLabel(run.trace.color.output) : traceColors[monitor.colorBy]}</small>
  </SubmenuRow>
</MappingSection>
