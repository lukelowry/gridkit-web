<script lang="ts" module>
  import { nominalVoltage } from 'formats';
  import {
    categoryMap, drawnColormap, errorMessage, isVoltage, paletteLabel, themeKind, voltagePalette,
    type Domain, type Encoding, type Preferences, type ScaledProperty, type ThemeColormap,
  } from 'workspace';
  const rounded = (value: number) => String(Number(value.toPrecision(3)));
  /** What a scale spans, as Extents names it: `0.8 – 1.2 p.u.` for a fixed range. */
  export function spanName(domain: Domain, recorded: boolean, unit: string) {
    if (Array.isArray(domain)) return `${rounded(domain[0])} – ${rounded(domain[1])}${unit ? ' ' + unit : ''}`;
    return !recorded ? 'Whole case' : domain === 'all' ? 'Whole simulation' : 'Each time step';
  }
</script>

<script lang="ts">
  import { colormapCss, type Colormap, type ColormapCssOptions } from 'latkit';
  import Flyout from '../../ui/Flyout.svelte';
  import Icon from '../../ui/Icon.svelte';
  import MeasureChoices from './MeasureChoices.svelte';
  import PaletteChoices from './PaletteChoices.svelte';
  import CategoryColors from './CategoryColors.svelte';
  import { getSession } from '../../context.js';
  const { mappings } = getSession();
  // How one property spans what it reads; every choice applies at once.
  let { row, settings, fit, dark, samples }: {
    row: ScaledProperty; settings: Preferences;
    /** The ground and contrast the network draws its colors at, and whether that ground is dark. */
    fit: ColormapCssOptions; dark: boolean;
    /** Values the column holds, for categories of them. */
    samples: () => Promise<(string | number)[]>;
  } = $props();
  const id = $props.id();
  const { encoding, measure, info, recorded, unit, constraint, signed: centered } = $derived(row.scale);
  const ranged = $derived(encoding.kind === 'field' ? null : encoding);
  const colormap = $derived(encoding.kind === 'colormap' ? encoding : null);
  const categories = $derived(colormap && typeof colormap.colormap === 'object' && colormap.colormap.kind === 'categorical' ? colormap.colormap : null);
  const text = $derived(info?.kind === 'text');
  const examples = async () => { const values = await samples(); return categoryMap(values.length ? values : [text ? 'Category 1' : 1]); };
  /** What was typed of a range's ends, kept while it is not yet one; and what is wrong with each range. */
  let texts = $state<Record<string, string>>({});
  let issues = $state<Record<string, string>>({});
  /** Keep Fixed selected until both values are entered. */
  let fixing = $state(false);
  const write = (next: Encoding) => mappings.set(row, next);
  function typed(range: 'extents' | 'output', end: 0 | 1, input: string, current: readonly [number, number] | null, make: (pair: [number, number]) => Encoding) {
    texts = { ...texts, [range + end]: input };
    const ends = ([0, 1] as const).map(at => texts[range + at] ?? (current ? String(current[at]) : ''));
    const pair = ends.map(Number) as [number, number];
    try {
      if (ends.some(end => !end.trim()) || !pair.every(Number.isFinite)) throw new Error('Enter both ends.');
      write(make(pair));
      issues = { ...issues, [range]: '' };
      if (range === 'extents') fixing = false;
    } catch (cause) { issues = { ...issues, [range]: errorMessage(cause, 'Enter both ends.') }; }
  }
  /** Shows a range as it is once its ends are left, unless they are not one yet. */
  function settle(range: 'extents' | 'output') {
    if (!issues[range]) texts = Object.fromEntries(Object.entries(texts).filter(([key]) => !key.startsWith(range)));
  }

  const domain = $derived(ranged?.domain ?? 'shown');
  const span = $derived(fixing || Array.isArray(domain) ? 'fixed' : recorded ? domain : 'shown');
  const spans = $derived(recorded ? (['all', 'shown', 'fixed'] as const) : (['shown', 'fixed'] as const));
  function setExtent(choice: 'shown' | 'all' | 'fixed') {
    issues = { ...issues, extents: '' }; texts = {};
    fixing = choice === 'fixed';
    if (choice !== 'fixed') write({ ...ranged!, domain: choice });
  }

  // The network's palette of the kind this reads: a deviation's diverging one, a magnitude's sequential one.
  const ownKind = $derived<ThemeColormap['kind']>(colormap && themeKind(colormap.colormap)
    || (centered ? 'diverging' : 'sequential'));
  const css = (map: unknown) => colormapCss(drawnColormap(map, settings, dark) as Colormap, fit);
  function paint(map: Colormap | ThemeColormap) {
    const categorical = typeof map === 'object' && 'colors' in map && map.kind === 'categorical';
    write({ ...colormap!, colormap: map, domain: categorical ? 'shown' : colormap!.domain });
  }
  const custom = $derived(colormap && typeof colormap.colormap === 'object' && !categories && !isVoltage(colormap.colormap) && !themeKind(colormap.colormap)
    ? colormap.colormap as Colormap : null);
  const scale = $derived(encoding.kind === 'scale' ? encoding : null);
  const outputUnit = $derived(row.path === 'bearing' ? '°' : /radius|width|size|offset/.test(row.path) ? 'px' : '');
  const shown = (range: 'extents' | 'output', end: 0 | 1, pair: readonly [number, number] | null) =>
    texts[range + end] ?? (pair ? String(Number(pair[end].toPrecision(6))) : '');
</script>

{#snippet ends(range: 'extents' | 'output', pair: readonly [number, number] | null, suffix: string, make: (pair: [number, number]) => Encoding)}
  <div class="scale-range">
    {#each [0, 1] as const as end (end)}
      <span class="c-field">
        <input type="number" step="any" aria-label={end ? 'Maximum' : 'Minimum'} min={range === 'output' && constraint ? 0 : undefined}
          aria-invalid={!!issues[range] || undefined} title={issues[range] || undefined} value={shown(range, end, pair)}
          oninput={event => typed(range, end, event.currentTarget.value, pair, make)} onchange={() => settle(range)} />
        {#if suffix}<span class="c-field__suffix">{suffix}</span>{/if}
      </span>
    {/each}
  </div>
{/snippet}

{#if recorded || ranged && !categories && !text && row.control !== 'speed'}
  <fieldset class="c-options">
    <legend>Display</legend>
    {#if recorded}
      <MeasureChoices output={recorded} unit={info?.unit} value={measure.basis} onchange={basis => mappings.measure(row, basis)} />
    {/if}
    {#if ranged && !categories && !text && row.control !== 'speed'}
      <label class="c-action"><input type="checkbox" checked={ranged.magnitude} onchange={() => mappings.measure(row, measure.basis, !ranged.magnitude)} /><Icon name="absolute" />Absolute value</label>
    {/if}
  </fieldset>
{/if}
{#if categories}
  <fieldset class="c-options">
    <legend>Categories</legend>
    <div class="categories"><CategoryColors map={categories} numeric={!text} onchange={map => write({ ...colormap!, colormap: map })} /></div>
  </fieldset>
{:else if ranged}
  <fieldset class="c-options">
    <legend>Extents</legend>
    {#each spans as choice (choice)}
      <label class="c-action"><input type="radio" name={id + '-extents'} checked={span === choice} onchange={() => setExtent(choice)} />
        {choice === 'fixed' ? 'Fixed' : spanName(choice, !!recorded, unit)}</label>
    {/each}
    {#if span === 'fixed'}
      {@render ends('extents', Array.isArray(domain) ? domain : null, unit, pair => ({ ...ranged, domain: pair }))}
    {:else}
      <label class="center" title="Extents reach as far below this value as above it"><span>Center</span>
        <span class="c-field">
          <input type="number" step="any" aria-label="Center" value={ranged.center ?? ''} onchange={event => {
            const center = event.currentTarget.valueAsNumber;
            write({ ...ranged, center: Number.isFinite(center) ? center : null });
          }} />
          {#if unit}<span class="c-field__suffix">{unit}</span>{/if}
        </span>
      </label>
    {/if}
  </fieldset>
{/if}
{#if colormap && !text}
  <div class="c-options">
    <Flyout label="Colormap" width={240}>
      <span class="c-action__label">Colormap</span><i class="c-ramp swatch" style:background={css(colormap.colormap)}></i>
      {#snippet panel()}
        {#snippet choice(label: string, map: Colormap | ThemeColormap, checked: boolean)}
          <label class="c-action"><input type="radio" name={id + '-colormap'} {checked} onchange={() => paint(map)} /><span class="c-action__label">{label}</span><i class="c-ramp swatch" style:background={css(map)}></i></label>
        {/snippet}
        <div class="palettes">
          <div class="c-options" role="group" aria-label="Network">
            {@render choice(ownKind === 'diverging' ? 'Diverging palette' : 'Sequential palette', { kind: ownKind }, !!themeKind(colormap.colormap))}
            {#if isVoltage(colormap.colormap) || encoding.field === nominalVoltage}
              {@render choice('Voltage levels', voltagePalette(false), isVoltage(colormap.colormap))}
            {/if}
            <!-- A case's column holds the values to tell apart; a run's output has none before it plays. -->
            {#if !recorded}
              {#await categories ?? examples() then palette}
                {@render choice('Distinct values', palette, !!categories)}
              {:catch}
                <span>Distinct values unavailable</span>
              {/await}
            {/if}
            {#if custom}{@render choice(paletteLabel(custom), custom, true)}{/if}
          </div>
          <PaletteChoices diverging={ownKind === 'diverging'} selected={colormap.colormap} {css} onchange={paint} name={id + '-colormap'} />
        </div>
      {/snippet}
    </Flyout>
  </div>
{/if}
{#if scale}
  <fieldset class="c-options">
    <legend>{row.name}</legend>
    {@render ends('output', scale.scale, outputUnit, pair => ({ ...scale, scale: pair }))}
  </fieldset>
{/if}
<div class="c-options">
  <button type="button" class="c-action" disabled={!fixing && mappings.atDefault(row)}
    onclick={() => { fixing = false; texts = {}; issues = {}; mappings.reset(row); }}><Icon name="undo" />Reset</button>
</div>

<style>
  .center { display: flex; align-items: center; gap: var(--spacing-sm); padding: var(--spacing-2xs) var(--spacing-sm) var(--spacing-xs); }
  .center .c-field { flex: 1; min-width: 0; }
  .center input { min-width: 0; }
  .categories { display: grid; gap: var(--spacing-xs); padding: var(--spacing-2xs) var(--spacing-sm) var(--spacing-xs); }
  .swatch { flex: none; width: 56px; }
  /* As long as a select's list, scrolled within. */
  .palettes { max-height: 24rem; overflow: auto; overscroll-behavior: contain; }
</style>
