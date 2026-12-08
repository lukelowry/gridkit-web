<script lang="ts">
  import { traceColors, type MonitorOptions } from './plot.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import type { RunSession } from './run.svelte.js';
  import type { Quantity } from './channels.js';
  import type { Command } from '../ui/menu.js';
  import MappingSection from '../mappings/MappingSection.svelte';
  import SubmenuRow from '../ui/SubmenuRow.svelte';

  let { monitor, preferences, run, previous }: { monitor: MonitorOptions; preferences: PreferencesState;
    run: RunSession; previous: boolean } = $props();
  function valueChoice(quantity: Quantity): Command {
    const choice = { label: quantity.label, checked: quantity.key === run.quantity?.key, run: () => run.select(quantity.key) };
    if (!run.needsDerivation(quantity)) return choice;
    const busy = run.derivation === 'deriving';
    return { ...choice, icon: 'refresh', disabled: run.busy, busy,
      description: busy ? 'Computing' : run.busy ? 'Computed once the run ends' : 'Compute' };
  }
  const values = $derived([...new Set(run.quantities.map(q => q.scope))].map(scope => ({
    label: scope, items: run.quantities.filter(q => q.scope === scope).map(valueChoice),
  })));
</script>

<MappingSection title="Trace Mappings">
  <SubmenuRow label="Trace value" data-picker-choice disabled={previous || !values.length} groups={values}>
    <span class="c-action__label">Value</span><small class="c-action__detail">{run.quantity?.label}</small>
  </SubmenuRow>
  <SubmenuRow label="Trace color" data-picker-choice groups={[Object.entries(traceColors).map(([key, label]) => ({
    label, checked: monitor.colorBy === key, run: () => preferences.setPlot({ ...preferences.plot, colorBy: key }),
  }))]}>
    <span class="c-action__label">Color</span><small class="c-action__detail">{traceColors[monitor.colorBy]}</small>
  </SubmenuRow>
</MappingSection>
