<script lang="ts">
  import { untrack } from 'svelte';
  import { colormaps } from 'latkit';
  import { record } from '@gridkit/library';
  import { monitorSchema, networkSchema } from './renderer.js';
  import type { MonitorOptions } from '../simulation/plot.js';

  let { kind, own, monitor, inherited, onchange, oninvalid }: {
    kind: 'network' | 'plot'; own: unknown; monitor: MonitorOptions; inherited: MonitorOptions;
    onchange: (value: unknown) => void; oninvalid: (invalid: boolean) => void;
  } = $props();
  let invalid = $state('');
  let draft = $state<string>();
  const configuration = $derived(record(own) ?? {});
  const json = $derived(JSON.stringify(configuration, null, 2));
  const palettes = colormaps();
  const choices = [
    { key: 'follow', label: 'Camera follow', values: ['', 'trail', 'grow', 'page', 'center'] },
    { key: 'interpolation', label: 'Interpolation', values: ['linear', 'stepBefore', 'stepAfter'] },
    { key: 'fill', label: 'Trace fill', values: ['none', 'baseline', 'band'] },
    { key: 'groupBy', label: 'Band grouping', values: ['all', 'class', 'area'] },
    { key: 'colorBy', label: 'Trace color', values: ['series', 'value'] },
  ] as const;
  const numeric = [
    { key: 'windowSeconds', label: 'Follow window (s)', min: 0.000001 },
    { key: 'width', label: 'Trace width (px)', min: 0, max: 64 },
    { key: 'baseline', label: 'Fill baseline' },
    { key: 'fillOpacity', label: 'Fill opacity', min: 0, max: 1 },
  ] as const;
  function update(value: unknown, editingJson = false) {
    const parsed = (kind === 'plot' ? monitorSchema : networkSchema).safeParse(value);
    invalid = parsed.success ? '' : parsed.error.issues.map(i => i.path.join('.') + ' ' + i.message).join('. ');
    if (parsed.success) { if (!editingJson) draft = undefined; onchange(parsed.data); }
  }
  function edit(key: string, value: unknown) { update({ ...configuration, [key]: value }); }
  function inherit(key: string) {
    const next = { ...configuration }; delete next[key]; update(next);
  }
  $effect(() => { const blocked = !!invalid; untrack(() => oninvalid(blocked)); });
</script>

{#if kind === 'plot'}
  {#each choices as choice (choice.key)}
    <label class="property-row">{choice.label}
      <select aria-label={choice.label} value={Object.hasOwn(configuration, choice.key) ? monitor[choice.key] ?? '' : 'inherit'}
        onchange={({ currentTarget }) => currentTarget.value === 'inherit' ? inherit(choice.key) : edit(choice.key, currentTarget.value || null)}>
        <option value="inherit">Inherit ({inherited[choice.key] ?? 'fixed'})</option>
        {#each choice.values as name (name)}<option value={name}>{name || 'fixed'}</option>{/each}
      </select>
    </label>
  {/each}
  {#each numeric as entry (entry.key)}
    <label class="property-row">{entry.label}
      <input type="number" aria-label={entry.label} step="any" min={'min' in entry ? entry.min : undefined} max={'max' in entry ? entry.max : undefined}
        placeholder={String(inherited[entry.key])} value={Object.hasOwn(configuration, entry.key) ? monitor[entry.key] : ''}
        onchange={({ currentTarget }) => currentTarget.value === '' ? inherit(entry.key) : edit(entry.key, currentTarget.valueAsNumber)} />
    </label>
  {/each}
  <label class="property-row">Trace palette
    <select aria-label="Trace palette" value={!Object.hasOwn(configuration, 'palette') ? 'inherit' : typeof monitor.palette === 'string' ? monitor.palette : 'custom'}
      onchange={({ currentTarget }) => currentTarget.value === 'inherit' ? inherit('palette') : edit('palette', currentTarget.value)}>
      <option value="inherit">Inherit</option>
      {#if typeof monitor.palette === 'object'}<option value="custom" disabled>Custom palette</option>{/if}
      {#each palettes as p (p.name)}<option value={p.name}>{p.label}</option>{/each}
    </select>
  </label>
  <label class="property-row">Draw ahead of playhead
    <select value={configuration.ahead === undefined ? 'inherit' : String(monitor.ahead)}
      onchange={({ currentTarget }) => currentTarget.value === 'inherit' ? inherit('ahead') : edit('ahead', currentTarget.value === 'true')}>
      <option value="inherit">Inherit</option><option value="true">On</option><option value="false">Off</option>
    </select>
  </label>
{/if}
<details class="advanced">
  <summary>Advanced {kind === 'plot' ? 'monitor' : 'network'} settings</summary>
  <label>View settings JSON
    <textarea aria-label={kind + ' settings JSON'} rows="10" spellcheck="false" value={draft ?? json}
      onblur={() => { if (!invalid) draft = undefined; }}
      oninput={({ currentTarget }) => {
        draft = currentTarget.value;
        try { const next: unknown = JSON.parse(draft || '{}'); update(next, true); }
        catch { invalid = 'Enter a JSON object.'; }
      }}></textarea>
  </label>
</details>
{#if invalid}<p role="alert">{invalid}</p>{/if}
<button type="button" disabled={!Object.keys(configuration).length && !invalid} onclick={() => { draft = undefined; invalid = ''; onchange(undefined); }}>
  Reset {kind === 'plot' ? 'monitor' : 'network'} overrides
</button>

<style>
  .advanced { margin-block: var(--spacing-md); }
  textarea { display: block; width: 100%; font-family: monospace; }
</style>
