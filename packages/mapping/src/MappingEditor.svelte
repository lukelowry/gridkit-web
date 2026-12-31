<script lang="ts">
  import { sampledName } from 'case';
  import { nominalVoltage } from 'formats';
  import { onDestroy } from 'svelte';
  import type { Extent } from 'solver';
  import { errorMessage } from 'ui';
  import Popover from 'ui/Popover.svelte';
  import RangeFields from 'ui/RangeFields.svelte';
  import CategoryDialog from './CategoryDialog.svelte';
  import CurveDialog from './CurveDialog.svelte';
  import MappingField from './MappingField.svelte';
  import PaletteChoices from './PaletteChoices.svelte';
  import { extentOf, linearCurve, outputExtent, reframe, rescaleOutputs, type Curve } from './curve.js';
  import { curvePath, outputsOf } from './curve-plot.js';
  import { pinned, signed } from './defaults.js';
  import type { Mapping, Scaled } from './mapping.js';
  import { categorical, categoryMap, categoryNames, paletteCss, paletteLabel, type Look, type Palette } from './palettes.js';
  import type { AutoExtent, MappingRow } from './rows.js';

  let { row, mapping, look }: { row: MappingRow; mapping: Scaled | Extract<Mapping, { kind: 'series' }>; look: Look } = $props();
  const id = $props.id(), life = new AbortController();
  onDestroy(() => life.abort());
  const { property, unit } = $derived(row), axis = $derived(row.property.path === 'x');
  /** What reads a signal; null where each series has a color of its own. */
  const scaled = $derived(mapping.kind === 'series' ? null : mapping), series = $derived(!scaled);
  const palette = $derived(mapping.kind === 'scale' ? null : mapping.palette);
  const categories = $derived(!series && typeof palette === 'object' && palette?.kind === 'categorical' ? palette : null);
  const text = $derived(typeof categories?.values?.[0] === 'string');
  const curve = $derived(categories || !scaled ? null : scaled.curve);
  const field = $derived(scaled?.field), magnitude = $derived(!!scaled?.magnitude), recorded = $derived(!!field && sampledName(field) !== null);
  const domain = $derived(curve && curve.domain !== 'fixed' ? curve.domain : null);
  // Moving a point or changing palettes does not change the signal being measured.
  const extent = $derived<AutoExtent | null>(domain && field ? { field, magnitude, domain } : null);

  let palettes = $state(false), editing = $state(false), issue = $state('');
  const close = () => { editing = false; };
  const bend = (curve: Curve) => row.set({ ...scaled!, curve });

  const percent = $derived(property.limit === 'fraction');
  const suffix = $derived(percent || palette ? '%' : property.unit ?? '');
  const factor = $derived(percent ? 100 : 1);
  /** The center and limits put aside when a signal's extents turn fixed or automatic, for turning them back. */
  let aside: { field: string; center: number | null; limits?: Extent } | undefined;
  /** Measured limits as someone would type them, unless they are too close together to round. */
  function rounded(limits: Extent): Extent {
    const [low, high] = limits.map(value => Number(value.toPrecision(5))) as [number, number];
    return low < high ? [low, high] : limits;
  }
  async function setExtents(select: HTMLSelectElement) {
    const from = curve!, kept = aside && aside.field === field ? aside : aside = { field: field!, center: null };
    issue = '';
    if (from.domain === 'fixed') kept.limits = extentOf(from);
    else kept.center = from.center;
    if (select.value !== 'fixed') {
      bend(reframe(from, select.value === 'all' ? 'all' : 'shown', kept.center));
      return;
    }
    try {
      const limits = kept.limits ?? rounded(pinned(scaled!, await row.values.extent(extent!, life.signal), row.values.baseHz));
      // The mapping can change while its signal is measured.
      if (field === kept.field && curve && curve.domain !== 'fixed') bend(reframe(curve, limits, null));
    } catch (cause) {
      if (life.signal.aborted) return;
      select.value = from.domain;
      issue = errorMessage(cause, 'Could not read the signal range.');
    }
  }

  async function examples() {
    const values = await row.values.examples(field!, life.signal);
    return categoryMap(values.length ? values : [1]);
  }
  // The shared palette of this kind, diverging for signed changes and sequential for magnitudes.
  const own = $derived(palette === 'sequential' || palette === 'diverging' ? palette : scaled && signed(scaled) ? 'diverging' : 'sequential');
  const css = (palette: Palette) => paletteCss(palette, look);
  const paletteName = $derived(!palette ? '' : series && typeof palette === 'object' ? 'Series palette' : categories ? 'Distinct values' : paletteLabel(palette));
  function paint(palette: Palette, close: () => void) {
    close();
    if (!scaled) { if (palette !== 'sequential' && palette !== 'diverging' && palette !== 'voltage') row.set({ kind: 'series', palette }); return; }
    row.set({ kind: 'colormap', field: scaled.field, magnitude: scaled.magnitude, palette,
      curve: categorical(palette) ? linearCurve([0, 1], 'shown', null) : scaled.curve });
  }
  const custom = $derived(palette && typeof palette === 'object' && !categories && !series ? palette : null);
</script>

{#snippet choices(selected: Palette, close: () => void)}
  {#snippet choice(map: Palette, checked: boolean, label = paletteLabel(map))}
    <label class="c-action"><input type="radio" name={id + '-colormap'} {checked} onchange={() => paint(map, close)} /><span class="c-action__label">{label}</span><i class="c-ramp swatch" style:background={css(map)}></i></label>
  {/snippet}
  <div class="c-choice-group">
    {#if !series}
      <div class="c-options" role="group" aria-label="Palettes">
        {@render choice(own, selected === own)}
        {#if selected === 'voltage' || field === nominalVoltage}
          {@render choice('voltage', selected === 'voltage')}
        {/if}
        <!-- A case's column holds the values to tell apart; a run's output has none before it plays. -->
        {#if row.extents.shown && !recorded}
          {#await categories ?? examples() then palette}
            {@render choice(palette, !!categories, 'Distinct values')}
          {:catch}
            <span>Distinct values unavailable</span>
          {/await}
        {/if}
        {#if custom}{@render choice(custom, true)}{/if}
      </div>
    {/if}
    <PaletteChoices categorical={series} diverging={own === 'diverging'} {selected} {css} onchange={map => paint(map, close)} name={id + '-colormap'} />
  </div>
{/snippet}

{#if palette && !text}
  <MappingField label="Palette">
    <Popover label="Colormap" width={280}
      onopen={() => { palettes = true; }} onclose={() => { palettes = false; }}>
      {#snippet trigger(popup)}
        <button type="button" class="c-select" aria-label={'Colormap: ' + paletteName} title={paletteName}
          aria-haspopup="dialog" popovertarget={popup}>
          <span>{paletteName}</span><i class="c-ramp swatch" style:background={css(palette)}></i>
        </button>
      {/snippet}
      {#snippet children(close)}
        {#if palettes}{@render choices(palette, close)}{/if}
      {/snippet}
    </Popover>
  </MappingField>
{:else if curve && !palette && !axis}
  {@const [low, high] = outputExtent(curve)}
  <MappingField label="Range">
    <RangeFields range={[low * factor, high * factor]} unit={suffix} min={property.limit ? 0 : undefined} max={percent ? 100 : undefined}
      onchange={([low, high]) => bend(rescaleOutputs(curve, [low / factor, high / factor]))} />
  </MappingField>
{/if}
{#if categories}
  {@const names = categoryNames(categories).join(', ')}
  <MappingField label="Categories">
    <button type="button" class="c-select opens" aria-label={'Categories: ' + names} title={names} aria-haspopup="dialog" onclick={() => { editing = true; }}>
      <span>{names}</span>{#if text}<i class="c-ramp swatch" style:background={css(categories)}></i>{/if}
    </button>
  </MappingField>
  {#if editing}
    <CategoryDialog label={row.label + ' categories'} map={categories} numeric={!text} onclose={close}
      onchange={palette => row.set({ ...mapping, kind: 'colormap', palette } as Scaled)} />
  {/if}
{:else if curve}
  <MappingField label="Extents">
    <select aria-label="Extents" value={curve.domain} onchange={event => setExtents(event.currentTarget)}>
      {#each Object.entries(row.extents) as [value, label] (value)}<option {value}>{label}</option>{/each}
      <option value="fixed">Fixed</option>
    </select>
    {#if curve.domain === 'fixed'}
      <RangeFields range={extentOf(curve)} {unit} onchange={limits => bend(reframe(curve, limits, null))} />
    {/if}
    {#if issue}<span role="alert">{issue}</span>{/if}
  </MappingField>
  {#if !axis}
    {@const interpolation = curve.interpolation === 'pchip' ? 'Smooth' : 'Linear'}
    <MappingField label="Curve">
      <button type="button" class="c-select opens" aria-label={'Curve: ' + interpolation} aria-haspopup="dialog" onclick={() => { editing = true; }}>
        <span>{interpolation}</span>
        <svg class="swatch" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={curvePath(curve, extentOf(curve), palette ? [0, 1] : outputsOf(curve, property.range))} />
        </svg>
      </button>
    </MappingField>
    {#if editing}
      <CurveDialog {row} {curve} {extent} {suffix} percent={percent || !!palette} gradient={palette ? paletteCss(palette, look, 'to top') : undefined}
        onclose={close} onchange={bend} />
    {/if}
  {/if}
{/if}

<style>
  svg { display: block; height: 16px; overflow: visible; }
  path { fill: none; stroke: var(--color-primary-text); stroke-width: 1.6; vector-effect: non-scaling-stroke; }
</style>
