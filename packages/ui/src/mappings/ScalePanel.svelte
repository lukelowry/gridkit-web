<script lang="ts" module>
  import type { Domain } from './encoding.js';
  const rounded = (value: number) => String(Number(value.toPrecision(3)));
  /** What a scale spans, as Bounds names it: `0.8 – 1.2 p.u.` for a fixed range. */
  export function spanName(domain: Domain, recorded: boolean, unit: string) {
    if (Array.isArray(domain)) return `${rounded(domain[0])} – ${rounded(domain[1])}${unit ? ' ' + unit : ''}`;
    return !recorded ? 'Whole case' : domain === 'all' ? 'Whole simulation' : 'Each time step';
  }
</script>

<script lang="ts">
  import { colormapCss, type Colormap, type ColormapCssOptions } from 'latkit';
  import { bases, deviates, fieldOf, measureOf, measureUnit, outputMeasure, type Basis } from '../domain/measure.js';
  import type { Preferences } from '../preferences/definitions.js';
  import { sampledName } from '../simulation/sampled.js';
  import { errorMessage } from '../ui/errors.js';
  import Flyout from '../ui/Flyout.svelte';
  import Icon from '../ui/Icon.svelte';
  import { paletteLabel, palettes, themeKind, type ThemeColormap } from '../ui/ramps.js';
  import CategoryColors from './CategoryColors.svelte';
  import { drawnColormap, isVoltage, magnitudeOf, reading, voltageDomain, voltagePalette } from './defaults.js';
  import { encodingOf, nodeOf, type Encoding } from './encoding.js';
  import { basisIcons, categoryMap, type PropertyRow } from './mappings.js';
  import { numericConstraint } from './numeric.js';

  type Scaled = Extract<Encoding, { kind: 'field' | 'scale' | 'colormap' }>;
  // How one property spans what it reads; every choice applies at once.
  let { row, encoding, settings, fit, dark, samples, onchange }: {
    row: PropertyRow; encoding: Scaled; settings: Preferences;
    /** The ground and contrast the network draws its colors at, and whether that ground is dark. */
    fit: ColormapCssOptions; dark: boolean;
    /** Values the column holds, for categories of them. */
    samples: () => (string | number)[];
    onchange: (node: unknown) => void;
  } = $props();
  const id = $props.id();
  const measure = $derived(measureOf(encoding.field));
  const info = $derived(row.signals.find(field => field.id === measure.output));
  const recorded = $derived(sampledName(measure.output));
  const unit = $derived(measureUnit(info?.unit, measure.basis));
  const ranged = $derived(encoding.kind === 'field' ? null : encoding);
  const colormap = $derived(encoding.kind === 'colormap' ? encoding : null);
  const categories = $derived(colormap && typeof colormap.colormap === 'object' && colormap.colormap.kind === 'categorical' ? colormap.colormap : null);
  const text = $derived(info?.kind === 'text');
  const constraint = $derived(numericConstraint(row.path));
  const signal = $derived({ kind: info?.kind ?? 'number', ...info?.categories && { categories: info.categories } });

  const examples = () => { const values = samples(); return values.length ? values : [text ? 'Category 1' : 1]; };
  /** Reads `field` afresh, as Mappings does. */
  function read(field: string, magnitude: boolean) { onchange(reading(row, { ...signal, id: field }, magnitude)); }
  /** What Reset reads: this column as Mappings reads it. */
  const fresh = $derived(reading(row, { ...signal, id: encoding.field }, magnitudeOf(row, encoding.field, settings.changeColor)));
  /** What this column reads over by default, as it reads now. */
  const usual = $derived.by(() => {
    const usual = ranged && encodingOf(reading(row, { ...signal, id: encoding.field }, ranged.magnitude), row.control === 'direct' ? 'number' : row.control);
    return usual && (usual.kind === 'scale' || usual.kind === 'colormap') ? usual.domain : 'shown';
  });

  /** What was typed of a range's ends, kept while it is not yet one; and what is wrong with each range. */
  let texts = $state<Record<string, string>>({});
  let issues = $state<Record<string, string>>({});
  /** Whether Bounds is fixed before both its ends are typed. */
  let fixing = $state(false);
  const write = (next: Encoding) => onchange(nodeOf(next, constraint));
  function typed(range: 'bounds' | 'output', end: 0 | 1, input: string, current: readonly [number, number] | null, make: (pair: [number, number]) => Encoding) {
    texts = { ...texts, [range + end]: input };
    const ends = ([0, 1] as const).map(at => texts[range + at] ?? (current ? String(current[at]) : ''));
    const pair = ends.map(Number) as [number, number];
    try {
      if (ends.some(end => !end.trim()) || !pair.every(Number.isFinite)) throw new Error('Enter both ends.');
      onchange(nodeOf(make(pair), constraint));
      issues = { ...issues, [range]: '' };
      if (range === 'bounds') fixing = false;
    } catch (cause) { issues = { ...issues, [range]: errorMessage(cause, 'Enter both ends.') }; }
  }
  /** Shows a range as it is once its ends are left, unless they are not one yet. */
  function settle(range: 'bounds' | 'output') {
    if (!issues[range]) texts = Object.fromEntries(Object.entries(texts).filter(([key]) => !key.startsWith(range)));
  }

  const domain = $derived(ranged?.domain ?? 'shown');
  const span = $derived(fixing || Array.isArray(domain) ? 'fixed' : recorded ? domain : 'shown');
  const spans = $derived(recorded ? (['shown', 'all', 'fixed'] as const) : (['shown', 'fixed'] as const));
  /** A change keeps zero in the middle of bounds that fit it. */
  const centered = $derived(!ranged?.magnitude && deviates(outputMeasure(encoding.field)));
  function bound(choice: 'shown' | 'all' | 'fixed') {
    issues = { ...issues, bounds: '' }; texts = {};
    if (choice !== 'fixed') { fixing = false; write({ ...ranged!, domain: choice, center: ranged!.center ?? (centered ? 0 : null) }); }
    else if (Array.isArray(usual)) write({ ...ranged!, domain: usual });
    else fixing = true;
  }

  // The network's palette of the kind this reads: a deviation's diverging one, a magnitude's sequential one.
  const ownKind = $derived<ThemeColormap['kind']>(colormap && themeKind(colormap.colormap)
    || (!ranged?.magnitude && deviates(outputMeasure(encoding.field)) ? 'diverging' : 'sequential'));
  const css = (map: unknown) => colormapCss(drawnColormap(map, settings, dark) as Colormap, fit);
  const chosen = (map: unknown) => JSON.stringify(map) === JSON.stringify(colormap?.colormap);
  /** Reads through `map`, over its usual range where it leaves a palette of its own. */
  function paint(map: Colormap | ThemeColormap) {
    const own = categories || isVoltage(colormap!.colormap);
    const kind = typeof map === 'object' && 'colors' in map && map.kind === 'categorical' ? 'categorical' : isVoltage(map) ? 'voltage' : 'ramp';
    write({ ...colormap!, colormap: map,
      domain: kind === 'categorical' ? 'shown' : kind === 'voltage' ? [...voltageDomain] : own ? usual : colormap!.domain });
  }
  const custom = $derived(colormap && typeof colormap.colormap === 'object' && !categories && !isVoltage(colormap.colormap) && !themeKind(colormap.colormap)
    ? colormap.colormap as Colormap : null);
  const ramps = $derived.by(() => {
    const entries = palettes(ownKind === 'diverging');
    return [...new Set(entries.map(entry => entry.kind))].map(kind => [kind, entries.filter(entry => entry.kind === kind)] as const);
  });
  const kindNames: Record<string, string> = { sequential: 'Sequential', diverging: 'Diverging', cyclic: 'Cyclic' };

  const scale = $derived(encoding.kind === 'scale' ? encoding : null);
  const outputUnit = $derived(row.path === 'bearing' ? '°' : /radius|width|size|offset/.test(row.path) ? 'px' : '');
  const shown = (range: 'bounds' | 'output', end: 0 | 1, pair: readonly [number, number] | null) =>
    texts[range + end] ?? (pair ? String(Number(pair[end].toPrecision(6))) : '');
</script>

{#snippet ends(range: 'bounds' | 'output', pair: readonly [number, number] | null, suffix: string, make: (pair: [number, number]) => Encoding)}
  <div class="range">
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
      {#each Object.entries(bases) as [basis, choice] (basis)}
        {@const unavailable = choice.unavailable(measure.output, info?.unit)}
        <label class="c-action" title={unavailable || undefined}>
          <input type="radio" name={id + '-basis'} checked={measure.basis === basis} disabled={!!unavailable} onchange={() => {
            const field = fieldOf({ output: measure.output, basis: basis as Basis });
            read(field, magnitudeOf(row, field, settings.changeColor));
          }} />{#if basis === 'value'}<span class="mark"></span>{:else}<Icon name={basisIcons[basis as Exclude<Basis, 'value'>]} />{/if}{choice.label}
        </label>
      {/each}
    {/if}
    {#if ranged && !categories && !text && row.control !== 'speed'}
      <label class="c-action"><input type="checkbox" checked={ranged.magnitude} onchange={() => read(encoding.field, !ranged.magnitude)} /><Icon name="absolute" />Absolute value</label>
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
    <legend>Bounds</legend>
    {#each spans as choice (choice)}
      <label class="c-action"><input type="radio" name={id + '-bounds'} checked={span === choice} onchange={() => bound(choice)} />
        {choice === 'fixed' ? 'Fixed' : spanName(choice, !!recorded, unit)}</label>
    {/each}
    {#if span === 'fixed'}
      {@render ends('bounds', Array.isArray(domain) ? domain : null, unit, pair => ({ ...ranged, domain: pair }))}
    {:else}
      <label class="center" title="Bounds reach as far below this value as above it"><span>Center</span>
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
            {#if isVoltage(colormap.colormap) || encoding.field === 'params.kv'}
              {@render choice('Voltage levels', voltagePalette(false), isVoltage(colormap.colormap))}
            {/if}
            <!-- A case's column holds the values to tell apart; a run's output has none before it plays. -->
            {#if !recorded}{@render choice('Distinct values', categories ?? categoryMap(examples()), !!categories)}{/if}
            {#if custom}{@render choice(paletteLabel(custom), custom, true)}{/if}
          </div>
          {#each ramps as [kind, entries] (kind)}
            <fieldset class="c-options">
              <legend>{kindNames[kind]}</legend>
              {#each entries as entry (entry.name)}{@render choice(entry.label, entry.name, chosen(entry.name))}{/each}
            </fieldset>
          {/each}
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
  <button type="button" class="c-action" disabled={JSON.stringify(fresh) === JSON.stringify(row.value)}
    onclick={() => { fixing = false; texts = {}; issues = {}; onchange(fresh); }}><Icon name="undo" />Reset</button>
</div>

<style>
  .range { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--spacing-xs); padding: var(--spacing-2xs) var(--spacing-sm) var(--spacing-xs); }
  .range input { min-width: 0; }
  .center { display: flex; align-items: center; gap: var(--spacing-sm); padding: var(--spacing-2xs) var(--spacing-sm) var(--spacing-xs); }
  .center .c-field { flex: 1; min-width: 0; }
  .center input { min-width: 0; }
  .categories { display: grid; gap: var(--spacing-xs); padding: var(--spacing-2xs) var(--spacing-sm) var(--spacing-xs); }
  .swatch { flex: none; width: 56px; }
  /* As long as a select's list, scrolled within. */
  .palettes { max-height: 24rem; overflow: auto; overscroll-behavior: contain; }
  .mark { flex: none; width: var(--option-icon-size); }
</style>
