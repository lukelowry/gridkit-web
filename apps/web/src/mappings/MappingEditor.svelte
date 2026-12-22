<script lang="ts">
  import { onDestroy } from 'svelte';
  import { nominalVoltage } from 'formats';
  import {
    categoryMap, categoryNames, drawnColormap, errorMessage, extentOf, fixedExtent, isVoltage, linearCurve, outputExtent, paletteLabel,
    reframe, rescaleOutputs, themeKind, voltagePalette,
    type Encoding, type Extent, type ScaledMapping, type SignalExtent, type ThemeColormap,
  } from 'workspace';
  import { colormapCss, type Colormap } from 'latkit';
  import { getSession } from '../context.js';
  import Popover from '../ui/Popover.svelte';
  import RangeFields from '../ui/RangeFields.svelte';
  import CategoryDialog from './CategoryDialog.svelte';
  import CurveDialog from './CurveDialog.svelte';
  import MappingField from './MappingField.svelte';
  import PaletteChoices from './PaletteChoices.svelte';
  import { curvePath, outputsOf } from './curve-plot.js';

  let { row }: { row: ScaledMapping } = $props();
  const session = getSession(), id = $props.id(), life = new AbortController();
  onDestroy(() => life.abort());
  const { settings, fit, dark } = $derived(session.plan);
  const { encoding, measure, info, recorded, unit, signed: centered } = $derived(row.scale);
  const colormap = $derived(encoding.kind === 'colormap' ? encoding : null);
  const source = $derived(row.source);
  const series = $derived(source === 'series'), axis = $derived(row.path === 'x');
  const quantity = $derived(typeof source === 'object' && 'channels' in source ? source : null);
  const collection = $derived(typeof source === 'object' && 'collection' in source ? source.collection : undefined);
  const type = $derived(typeof source === 'object' && 'collection' in source ? source.class : undefined);
  const target = $derived(collection ? { collection, ...type && { class: type } } : null);
  const categories = $derived(!series && colormap && typeof colormap.colormap === 'object' && colormap.colormap.kind === 'categorical' ? colormap.colormap : null);
  const text = $derived(info?.kind === 'text');
  const curve = $derived(categories || series ? null : encoding.curve);
  const currentState = $derived(session.plan.state?.id ?? null);
  const field = $derived(encoding.field), magnitude = $derived(encoding.magnitude);
  const domain = $derived(curve && curve.domain !== 'fixed' ? curve.domain : null);
  // Moving a point or changing palettes does not change the signal being measured.
  const extent = $derived<SignalExtent | null>(domain && { target: target ?? quantity, field, magnitude, domain, state: currentState });

  let palettes = $state(false), editing = $state(false), issue = $state('');
  const close = () => { editing = false; };
  const write = (next: Encoding) => row.set(next);

  const percent = $derived(row.scale.constraint === 'fraction');
  const suffix = $derived(percent || colormap ? '%' : row.path === 'bearing' ? '°' : /radius|width|size|offset/.test(row.path) ? 'px' : '');
  const factor = $derived(percent ? 100 : 1);
  /** The center and limits put aside when a signal's extents turn fixed or automatic, for turning them back. */
  let aside: { field: string; center: number | null; limits?: Extent } | undefined;
  /** Measured limits as someone would type them, unless they are too close together to round. */
  function rounded(limits: Extent): Extent {
    const [low, high] = limits.map(value => Number(value.toPrecision(5))) as [number, number];
    return low < high ? [low, high] : limits;
  }
  async function setExtents(select: HTMLSelectElement) {
    const from = curve!, kept = aside?.field === field ? aside : aside = { field, center: null };
    issue = '';
    if (from.domain === 'fixed') kept.limits = extentOf(from);
    else kept.center = from.center;
    if (select.value !== 'fixed') {
      write({ ...encoding, curve: reframe(from, select.value === 'all' ? 'all' : 'shown', kept.center) } as Encoding);
      return;
    }
    try {
      const limits = kept.limits ?? rounded(fixedExtent(row.scale, await session.extent(extent!, life.signal), session.plan.document.details.baseHz));
      // The mapping can change while its signal is measured.
      if (field === kept.field && curve && curve.domain !== 'fixed') write({ ...encoding, curve: reframe(curve, limits, null) } as Encoding);
    } catch (cause) {
      if (life.signal.aborted) return;
      select.value = from.domain;
      issue = errorMessage(cause, 'Could not read the signal range.');
    }
  }

  async function examples() {
    if (!target) return;
    const values = await session.case.ask('categories', { target, field: measure.output, state: currentState });
    return categoryMap(values.length ? values : [text ? 'Category 1' : 1]);
  }
  // The shared palette of this kind, diverging for signed changes and sequential for magnitudes.
  const ownKind = $derived<ThemeColormap['kind']>(colormap && themeKind(colormap.colormap)
    || (centered ? 'diverging' : 'sequential'));
  const css = (map: unknown, direction = 'to right') =>
    colormapCss(drawnColormap(map, settings, dark) as Colormap, { ...fit, direction });
  const ownLabel = $derived(ownKind === 'diverging' ? 'Diverging palette' : 'Sequential palette');
  const paletteName = $derived(series && typeof colormap?.colormap === 'object' ? 'Series palette'
    : categories ? 'Distinct values' : isVoltage(colormap?.colormap) ? 'Voltage levels'
    : themeKind(colormap?.colormap) ? ownLabel
    : colormap ? paletteLabel(colormap.colormap as Colormap) : '');
  function paint(map: Colormap | ThemeColormap, close: () => void) {
    close();
    const categorical = typeof map === 'object' && 'colors' in map && map.kind === 'categorical';
    write({ ...colormap!, colormap: map, curve: categorical && !series ? linearCurve([0, 1], 'shown', null) : colormap!.curve });
  }
  const custom = $derived(colormap && typeof colormap.colormap === 'object' && !categories && !isVoltage(colormap.colormap) && !themeKind(colormap.colormap)
    ? colormap.colormap as Colormap : null);
</script>

{#snippet choices(selected: Colormap | ThemeColormap, close: () => void)}
  {#snippet choice(label: string, map: Colormap | ThemeColormap, checked: boolean)}
    <label class="c-action"><input type="radio" name={id + '-colormap'} {checked} onchange={() => paint(map, close)} /><span class="c-action__label">{label}</span><i class="c-ramp swatch" style:background={css(map)}></i></label>
  {/snippet}
  <div class="c-choice-group">
    {#if !series}
      <div class="c-options" role="group" aria-label="Palettes">
        {@render choice(ownLabel, { kind: ownKind }, !!themeKind(selected))}
        {#if isVoltage(selected) || encoding.field === nominalVoltage}
          {@render choice('Voltage levels', voltagePalette(false), isVoltage(selected))}
        {/if}
        <!-- A case's column holds the values to tell apart; a run's output has none before it plays. -->
        {#if target && !recorded}
          {#await categories ?? examples() then palette}
            {#if palette}{@render choice('Distinct values', palette, !!categories)}{/if}
          {:catch}
            <span>Distinct values unavailable</span>
          {/await}
        {/if}
        {#if custom}{@render choice(paletteLabel(custom), custom, true)}{/if}
      </div>
    {/if}
    <PaletteChoices categorical={series} diverging={ownKind === 'diverging'} {selected} {css} onchange={map => paint(map, close)} name={id + '-colormap'} />
  </div>
{/snippet}

{#if colormap && !text}
  <MappingField label="Palette">
    <Popover label="Colormap" width={280}
      onopen={() => { palettes = true; }} onclose={() => { palettes = false; }}>
      {#snippet trigger(popup)}
        <button type="button" class="c-select" aria-label={'Colormap: ' + paletteName} title={paletteName}
          aria-haspopup="dialog" popovertarget={popup}>
          <span>{paletteName}</span><i class="c-ramp swatch" style:background={css(colormap.colormap)}></i>
        </button>
      {/snippet}
      {#snippet children(close)}
        {#if palettes}{@render choices(colormap.colormap, close)}{/if}
      {/snippet}
    </Popover>
  </MappingField>
{:else if curve && !axis}
  {@const [low, high] = outputExtent(curve)}
  <MappingField label="Range">
    <RangeFields range={[low * factor, high * factor]} unit={suffix} min={row.scale.constraint ? 0 : undefined} max={percent ? 100 : undefined}
      onchange={([low, high]) => write({ ...encoding, curve: rescaleOutputs(curve, [low / factor, high / factor]) } as Encoding)} />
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
      onchange={map => write({ ...colormap!, colormap: map })} />
  {/if}
{:else if curve}
  <MappingField label="Extents">
    <select aria-label="Extents" value={curve.domain} onchange={event => setExtents(event.currentTarget)}>
      {#if recorded || !target}<option value="all">Whole simulation</option>{/if}
      {#if target}<option value="shown">{recorded ? 'Each time step' : 'Whole case'}</option>{/if}
      <option value="fixed">Fixed</option>
    </select>
    {#if curve.domain === 'fixed'}
      <RangeFields range={extentOf(curve)} {unit} onchange={limits => write({ ...encoding, curve: reframe(curve, limits, null) } as Encoding)} />
    {/if}
    {#if issue}<span role="alert">{issue}</span>{/if}
  </MappingField>
  {#if !axis}
    {@const interpolation = curve.interpolation === 'pchip' ? 'Smooth' : 'Linear'}
    <MappingField label="Curve">
      <button type="button" class="c-select opens" aria-label={'Curve: ' + interpolation} aria-haspopup="dialog" onclick={() => { editing = true; }}>
        <span>{interpolation}</span>
        <svg class="swatch" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={curvePath(curve, extentOf(curve), colormap ? [0, 1] : outputsOf(curve, row.range))} />
        </svg>
      </button>
    </MappingField>
    {#if editing}
      <CurveDialog {row} {curve} {extent} {suffix} percent={percent || !!colormap} gradient={colormap ? css(colormap.colormap, 'to top') : undefined}
        onclose={close} onchange={curve => write({ ...encoding, curve } as Encoding)} />
    {/if}
  {/if}
{/if}

<style>
  svg { display: block; height: 16px; overflow: visible; }
  path { fill: none; stroke: var(--color-primary-text); stroke-width: 1.6; vector-effect: non-scaling-stroke; }
</style>
