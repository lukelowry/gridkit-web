<script lang="ts">
  import { untrack } from 'svelte';
  import { colormaps } from 'latkit';
  import { record } from '@gridkit/library';
  import { watchNotice } from '../ui/toasts.svelte.js';
  import { monitorSchema } from './renderer.js';
  import { traceColors, type MonitorOptions } from '../simulation/plot.js';

  /** `own` is what this browser sets over the site's defaults; `monitor`, the options the monitor draws with. */
  let { own, monitor, onchange, oninvalid }: {
    own: unknown; monitor: MonitorOptions;
    onchange: (value: unknown) => void; oninvalid: (invalid: boolean) => void;
  } = $props();
  let invalid = $state('');
  watchNotice(() => invalid && `Monitor: ${invalid}`);
  const configuration = $derived(record(own) ?? {});
  const palettes = colormaps();
  const sections = [
    { label: 'Playback', rows: [
      { key: 'follow', label: 'Camera follow', options: { '': 'Fixed', trail: 'Trail', grow: 'Grow', page: 'Page', center: 'Center' } },
      { key: 'windowSeconds', label: 'Follow window', unit: 's', min: 0.000001, max: Infinity },
      { key: 'ahead', label: 'Draw ahead of playhead' },
    ] },
    { label: 'Trace', rows: [
      { key: 'width', label: 'Trace width', unit: 'px', min: 0, max: 64 },
      { key: 'interpolation', label: 'Interpolation', options: { linear: 'Linear', stepBefore: 'Step before', stepAfter: 'Step after' } },
      { key: 'colorBy', label: 'Trace color', options: traceColors },
      { key: 'palette', label: 'Trace palette' },
    ] },
    { label: 'Fill', rows: [
      { key: 'fill', label: 'Trace fill', options: { none: 'None', baseline: 'Baseline', band: 'Band' } },
      { key: 'baseline', label: 'Fill baseline', unit: '', min: -Infinity, max: Infinity },
      { key: 'fillOpacity', label: 'Fill opacity', unit: '', min: 0, max: 1 },
      { key: 'groupBy', label: 'Band grouping', options: { all: 'All', class: 'Class' } },
    ] },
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

{#each sections as section (section.label)}
  <h4>{section.label}</h4>
  {#each section.rows as entry (entry.key)}
    <label class="settings-row">{entry.label}
      {#if 'options' in entry}
        <select aria-label={entry.label} value={monitor[entry.key] ?? ''} onchange={({ currentTarget }) => edit(entry.key, currentTarget.value || null)}>
          {#each Object.entries(entry.options) as [value, label] (value)}<option {value}>{label}</option>{/each}
        </select>
      {:else if 'unit' in entry}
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
      {:else if entry.key === 'palette'}
        <select aria-label={entry.label} value={typeof monitor.palette === 'object' ? 'custom' : monitor.palette ?? ''}
          onchange={({ currentTarget }) => currentTarget.value ? edit('palette', currentTarget.value) : clear('palette')}>
          <option value="">Default</option>
          {#if typeof monitor.palette === 'object'}<option value="custom" disabled>Custom palette</option>{/if}
          {#each palettes as p (p.name)}<option value={p.name}>{p.label}</option>{/each}
        </select>
      {:else}
        <input type="checkbox" checked={monitor.ahead} onchange={({ currentTarget }) => edit('ahead', currentTarget.checked)} />
      {/if}
    </label>
  {/each}
{/each}
