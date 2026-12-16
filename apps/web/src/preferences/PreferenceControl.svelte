<script lang="ts">
  import { getAbortSignal, onDestroy, untrack } from 'svelte';
  import { colormaps, type ColormapName, type Length } from 'latkit';
  import {
    geographyFiles, paletteColors, paletteCss, rampNames, type PaletteSetting, type PreferenceField,
  } from '@gridkit/workspace';
  import { getWorkspace } from '../context.js';
  import Icon from '../ui/Icon.svelte';
  import LengthInput from '../ui/LengthInput.svelte';
  let { preference, value, label, id, disabled = false, onchange, oninvalid }: {
    preference: PreferenceField; value: string | Length | boolean | readonly string[]; label: string; id: string; disabled?: boolean; oninvalid?: (invalid: boolean) => void;
    onchange: (value: unknown) => void;
  } = $props();
  /** latkit's ramps by kind, as a palette chooses among them. */
  const ramps = ['sequential', 'diverging', 'cyclic'].map(kind => [kind, colormaps().filter(map => map.kind === kind && rampNames.includes(map.name))] as const);
  let error = $state('');
  $effect(() => { void value; void disabled; error = ''; });
  const { notices, library } = getWorkspace();
  notices.watch(() => error ? `${label}: ${error}` : '');
  const archives = $derived(preference.kind === 'archive' && !disabled && library.value
    ? geographyFiles(library.value, getAbortSignal()) : null);
  $effect(() => { const invalid = !!error; untrack(() => oninvalid?.(invalid)); });
  onDestroy(() => oninvalid?.(false));
  const title = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
  /** A choice's options in order, those sharing a heading in a run beneath it. */
  const runs = $derived.by(() => {
    if (preference.kind !== 'choice') return [];
    const { options, groups } = preference, all: { group: string | undefined; options: string[] }[] = [];
    for (const option of options) {
      const group = groups[option], last = all.at(-1);
      if (last && last.group === group) last.options.push(option);
      else all.push({ group, options: [option] });
    }
    return all;
  });
</script>

{#if preference.kind === 'boolean'}
  <input {disabled} {id} type="checkbox" aria-label={label} checked={value === true} onchange={event => onchange(event.currentTarget.checked)} />
{:else if preference.kind === 'choice'}
  <select {disabled} {id} aria-label={label} value={String(value)} onchange={event => onchange(event.currentTarget.value)}>
    {#each runs as run, index (index)}
      {#if run.group}<optgroup label={run.group}>{#each run.options as option (option)}<option value={option}>{preference.labels[option] ?? title(option)}</option>{/each}</optgroup>
      {:else}{#each run.options as option (option)}<option value={option}>{preference.labels[option] ?? title(option)}</option>{/each}{/if}
    {/each}
  </select>
{:else if preference.kind === 'length'}
  <LengthInput {id} {disabled} {label} value={value as Length} min={preference.min} max={preference.max} {onchange} />
{:else if preference.kind === 'number'}
  <span class="c-field">
    <input {disabled} {id} type="number" aria-label={label} min={preference.min} max={preference.max} step={preference.step} value={Number(value)}
      onchange={event => {
        const input = event.currentTarget;
        let next = Number.isFinite(input.valueAsNumber) ? Math.min(preference.max, Math.max(preference.min, input.valueAsNumber)) : Number(value);
        if (preference.step === 1) next = Math.round(next);
        onchange(next); input.value = String(next);
      }} />
    {#if preference.unit}<span class="c-field__suffix">{preference.unit}</span>{/if}
  </span>
{:else if preference.kind === 'color'}
  <div class="c-color-field">
    <input {disabled} type="color" aria-label={`${label} picker`} value={String(value).slice(0, 7) || '#808080'}
      oninput={event => onchange(event.currentTarget.value)} />
    <input {disabled} {id} aria-label={label} aria-invalid={!!error || undefined} aria-describedby={error ? id + '-error' : undefined} placeholder="Theme" value={String(value)} spellcheck="false"
      maxlength="9"
      onchange={event => {
        const result = preference.schema.safeParse(event.currentTarget.value.trim());
        error = result.success ? '' : 'Use a six- or eight-digit hex color.';
        if (result.success) onchange(result.data);
      }} />
  </div>
{:else if preference.kind === 'palette'}
  {@const colors = Array.isArray(value) ? value as readonly string[] : null}
  <div class="c-palette-field">
    <i class="c-ramp" style:background={paletteCss(value as PaletteSetting)}></i>
    <!-- Custom starts from the ramp chosen, five of its colors to change. -->
    <select {disabled} {id} aria-label={label} value={colors ? '' : String(value)}
      onchange={event => onchange(event.currentTarget.value || paletteColors(value as ColormapName))}>
      <option value="">Custom</option>
      {#each ramps as [kind, maps] (kind)}
        <optgroup label={title(kind)}>{#each maps as map (map.name)}<option value={map.name}>{map.label}</option>{/each}</optgroup>
      {/each}
    </select>
    {#if colors}
      <div class="stops">
        {#each colors as color, index (index)}
          <input {disabled} type="color" aria-label={`${label} color ${index + 1}`} value={color}
            onchange={event => onchange(colors.with(index, event.currentTarget.value))} />
        {/each}
        <span class="ends">
          <button type="button" class="c-icon-btn" aria-label={`Add a color to ${label}`} title="Add a color" disabled={disabled || colors.length >= 9}
            onclick={() => onchange([...colors, colors.at(-1)])}><Icon name="add" /></button>
          <button type="button" class="c-icon-btn" aria-label={`Remove the last color from ${label}`} title="Remove the last color" disabled={disabled || colors.length <= 2}
            onclick={() => onchange(colors.slice(0, -1))}><Icon name="remove" /></button>
        </span>
      </div>
    {/if}
  </div>
{:else if preference.kind === 'archive'}
  {#await archives}
    <select {id} aria-label={label} disabled><option>Loading map files…</option></select>
  {:then files}
    <select {id} aria-label={label} disabled={disabled || (!files?.length && !value)} value={String(value)} onchange={event => onchange(event.currentTarget.value)}>
      <option value="">{files?.length ? 'Choose a map file' : 'No additional map files'}</option>
      {#if value && !files?.includes(String(value))}<option value={String(value)}>{value} (unavailable)</option>{/if}
      {#each files ?? [] as file (file)}<option value={file}>{file}</option>{/each}
    </select>
  {:catch}
    <select {id} aria-label={label} disabled><option>Could not read library map files</option></select>
  {/await}
{:else}
  <input {disabled} {id} aria-label={label} placeholder="IBM Plex Sans" value={String(value)} maxlength="200"
    onchange={event => onchange(event.currentTarget.value)} />
{/if}

<span class="sr-only" id={id + '-error'}>{error}</span>

<style>
  .c-palette-field { display: grid; gap: var(--spacing-compact); min-width: 0; }
  .stops { display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-compact); }
  .stops input { inline-size: 28px; padding: 0; }
  .ends { display: flex; gap: var(--spacing-compact); }
</style>
