<script lang="ts">
  import { untrack } from 'svelte';
  import { colormaps } from 'latkit';
  import { record } from '@gridkit/library';
  import { watchNotice } from '../ui/toasts.svelte.js';
  import { monitorSchema } from './renderer.js';
  import type { MonitorOptions } from '../simulation/plot.js';

  /** `own` is what this browser sets over the site's defaults; `monitor`, the options the monitor draws with. */
  let { own, monitor, onchange, oninvalid }: {
    own: unknown; monitor: MonitorOptions;
    onchange: (value: unknown) => void; oninvalid: (invalid: boolean) => void;
  } = $props();
  let invalid = $state('');
  watchNotice(() => invalid && `Monitor: ${invalid}`);
  const configuration = $derived(record(own) ?? {});
  const palettes = colormaps();
  const choices = [
    { key: 'follow', label: 'Camera follow', options: { '': 'Fixed', trail: 'Trail', grow: 'Grow', page: 'Page', center: 'Center' } },
    { key: 'interpolation', label: 'Interpolation', options: { linear: 'Linear', stepBefore: 'Step before', stepAfter: 'Step after' } },
    { key: 'fill', label: 'Trace fill', options: { none: 'None', baseline: 'Baseline', band: 'Band' } },
    { key: 'groupBy', label: 'Band grouping', options: { all: 'All', class: 'Class' } },
    { key: 'colorBy', label: 'Trace color', options: { series: 'Series', value: 'Value' } },
  ] as const;
  const numeric = [
    { key: 'windowSeconds', label: 'Follow window', unit: 's', min: 0.000001, max: Infinity },
    { key: 'width', label: 'Trace width', unit: 'px', min: 0, max: 64 },
    { key: 'baseline', label: 'Fill baseline', unit: '', min: -Infinity, max: Infinity },
    { key: 'fillOpacity', label: 'Fill opacity', unit: '', min: 0, max: 1 },
  ] as const;
  function update(value: unknown) {
    const parsed = monitorSchema.safeParse(value);
    invalid = parsed.success ? '' : parsed.error.issues.map(i => i.path.join('.') + ' ' + i.message).join('. ');
    if (!parsed.success) return;
    onchange(Object.keys(parsed.data).length ? parsed.data : undefined);
  }
  function edit(key: string, value: unknown) { update({ ...configuration, [key]: value }); }
  function clear(key: string) {
    const next = { ...configuration }; delete next[key]; update(next);
  }
  $effect(() => { const blocked = !!invalid; untrack(() => oninvalid(blocked)); });
</script>

  {#each choices as choice (choice.key)}
    <label class="property-row">{choice.label}
      <select aria-label={choice.label} value={monitor[choice.key] ?? ''} onchange={({ currentTarget }) => edit(choice.key, currentTarget.value || null)}>
        {#each Object.entries(choice.options) as [value, label] (value)}<option {value}>{label}</option>{/each}
      </select>
    </label>
  {/each}
  {#each numeric as entry (entry.key)}
    <label class="property-row">{entry.label}
      <span class="c-field">
        <input type="number" aria-label={entry.label} step="any" min={Number.isFinite(entry.min) ? entry.min : undefined} max={Number.isFinite(entry.max) ? entry.max : undefined}
          placeholder={String(monitor[entry.key])} value={monitor[entry.key]}
          onchange={({ currentTarget }) => {
            if (currentTarget.value === '' || !Number.isFinite(currentTarget.valueAsNumber)) { clear(entry.key); return; }
            const next = Math.min(entry.max, Math.max(entry.min, currentTarget.valueAsNumber));
            currentTarget.value = String(next);
            edit(entry.key, next);
          }} />
        {#if entry.unit}<span class="c-field__suffix">{entry.unit}</span>{/if}
      </span>
    </label>
  {/each}
  <label class="property-row">Trace palette
    <select aria-label="Trace palette" value={typeof monitor.palette === 'object' ? 'custom' : monitor.palette ?? ''}
      onchange={({ currentTarget }) => currentTarget.value ? edit('palette', currentTarget.value) : clear('palette')}>
      <option value="">Default</option>
      {#if typeof monitor.palette === 'object'}<option value="custom" disabled>Custom palette</option>{/if}
      {#each palettes as p (p.name)}<option value={p.name}>{p.label}</option>{/each}
    </select>
  </label>
  <label class="property-row">Draw ahead of playhead
    <input type="checkbox" checked={monitor.ahead} onchange={({ currentTarget }) => edit('ahead', currentTarget.checked)} />
  </label>
