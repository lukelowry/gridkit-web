<script lang="ts">
  import { getAbortSignal, type Snippet } from 'svelte';
  import { nominalVoltage } from 'formats';
  import {
    categoryMap, drawnColormap, errorMessage, isVoltage, linearCurve, paletteLabel, themeKind, voltagePalette,
    type Encoding, type Extent, type ScaledMapping, type ThemeColormap,
  } from 'workspace';
  import Popover from '../ui/Popover.svelte';
  import CurveEditor from './CurveEditor.svelte';
  import { colormapCss, type Colormap } from 'latkit';
  import PaletteChoices from './PaletteChoices.svelte';
  import CategoryColors from './CategoryColors.svelte';
  import { getSession } from '../context.js';
  const session = getSession();
  const { settings, fit, dark } = $derived(session.plan);
  let { active, row, signal }: {
    active: boolean; row: ScaledMapping; signal: Snippet;
  } = $props();
  const currentState = $derived(session.plan.state?.id ?? null);
  const id = $props.id();
  const { encoding, measure, info, recorded, signed: centered } = $derived(row.scale);
  const colormap = $derived(encoding.kind === 'colormap' ? encoding : null);
  const source = $derived(row.source);
  const series = $derived(source === 'series');
  const target = $derived(typeof source === 'object' && 'collection' in source ? source : null);
  const categories = $derived(!series && colormap && typeof colormap.colormap === 'object' && colormap.colormap.kind === 'categorical' ? colormap.colormap : null);
  const text = $derived(info?.kind === 'text');
  async function examples() {
    if (!target) return;
    const values = await session.case.ask('categories', { target, field: measure.output, state: currentState });
    return categoryMap(values.length ? values : [text ? 'Category 1' : 1]);
  }
  const field = $derived(encoding.field), magnitude = $derived(encoding.magnitude);
  const domain = $derived(categories || series ? null : encoding.curve.domain);
  const quantity = $derived(typeof source === 'object' && 'channels' in source ? source : null);
  const collection = $derived(target?.collection), type = $derived(target?.class);
  let bounds = $state.raw<Extent | null>(null);
  let issue = $state('');
  // Moving a knot or changing palettes does not change the signal being measured.
  $effect(() => {
    bounds = null;
    issue = '';
    if (!domain || domain === 'fixed') return;
    const signal = getAbortSignal();
    const query = collection ? { collection, ...type && { class: type } } : quantity;
    if (!query) { bounds = session.simulation.run?.timeline ?? null; return; }
    const update = (range: Extent | null) => { if (!signal.aborted) bounds = range; };
    const failed = (cause: unknown) => { if (!signal.aborted) issue = errorMessage(cause, 'Could not read the signal range.'); };
    if (recorded) {
      session.simulation.run?.watchExtent({
        target: query, field, magnitude, domain, active: () => active, signal, update, failed,
      });
    } else if ('collection' in query) {
      session.case.ask('extent', { target: query, field, magnitude, state: currentState }, signal).then(update, failed);
    }
  });
  let palettes = $state(false);
  const write = (next: Encoding) => row.set(next);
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

{#snippet palette()}
  {#if colormap && !text}
    <Popover label="Colormap" width={280} align="end"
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
  {/if}
{/snippet}

{#if series || categories}
  {#if !text}<div class="mapping-field"><span>Palette</span>{@render palette()}</div>{/if}
  <div class="mapping-field"><span>Signal</span>{@render signal()}</div>
  {#if categories}
    <fieldset class="c-options">
      <legend>Categories</legend>
      <div class="categories"><CategoryColors map={categories} numeric={!text} onchange={map => write({ ...colormap!, colormap: map })} /></div>
    </fieldset>
  {/if}
{:else}
  {#key row.reads[0]?.output + '/' + encoding.field}
    <CurveEditor {row} {signal} palette={colormap ? palette : undefined} curve={encoding.curve} {bounds} baseHz={session.plan.document.details.baseHz}
      gradient={colormap ? css(colormap.colormap, 'to top') : undefined}
      onchange={curve => write({ ...encoding, curve })} />
  {/key}
  {#if issue}<span role="alert">{issue}</span>{/if}
{/if}

<style>
  .c-select { gap: var(--spacing-xs); }
  .c-select .swatch { width: min(20%, 56px); }
  .c-select span { flex: 1; }
  @container mapping (max-width: 21rem) {
    .c-select .swatch { width: var(--spacing-lg); }
  }
  .categories { display: grid; gap: var(--spacing-xs); }
  .swatch { flex: none; width: 56px; }
</style>
