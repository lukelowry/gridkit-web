<script lang="ts">
  import { getAbortSignal } from 'svelte';
  import { nominalVoltage } from 'formats';
  import {
    categoryMap, drawnColormap, errorMessage, isVoltage, linearCurve, paletteLabel, signalChoices, themeKind, voltagePalette,
    type Encoding, type Extent, type MarkDefinition, type ScaledProperty, type ThemeColormap,
  } from 'workspace';
  import CurveEditor from './CurveEditor.svelte';
  import { colormapCss, type Colormap } from 'latkit';
  import PaletteChoices from './PaletteChoices.svelte';
  import CategoryColors from './CategoryColors.svelte';
  import { getSession } from '../../context.js';
  const session = getSession(), { mappings } = session;
  const { settings, fit, dark } = $derived(session.plan);
  let { active, row, target }: {
    active: boolean; row: ScaledProperty; target: MarkDefinition['target'];
  } = $props();
  const currentState = $derived(session.plan.state?.id ?? null);
  const id = $props.id();
  const { encoding, measure, info, recorded, signed: centered } = $derived(row.scale);
  const sources = $derived.by(() => {
    const fields = row.signals.map(({ id, unit }) => ({ id, unit }));
    if (!info) fields.push({ id: measure.output, unit: undefined });
    return signalChoices(fields, field => field.id, ({ id, unit }, source) => {
      const label = row.signalLabel(id);
      const prefix = source === 'Monitor' || source === 'State' ? source + ' ' : '';
      const suffix = unit && source !== 'Derived' && label.toLowerCase() !== unit.toLowerCase() ? ' (' + unit + ')' : '';
      return { id, label: prefix + label + suffix };
    });
  });
  const colormap = $derived(encoding.kind === 'colormap' ? encoding : null);
  const categories = $derived(colormap && typeof colormap.colormap === 'object' && colormap.colormap.kind === 'categorical' ? colormap.colormap : null);
  const text = $derived(info?.kind === 'text');
  async function examples() {
    const values = await session.case.ask('categories', { target, field: measure.output, state: currentState });
    return categoryMap(values.length ? values : [text ? 'Category 1' : 1]);
  }
  const field = $derived(encoding.field), magnitude = $derived(encoding.magnitude);
  const domain = $derived(categories ? null : encoding.curve.domain);
  const collection = $derived(target.collection), type = $derived(target.class);
  let bounds = $state.raw<Extent | null>(null);
  let issue = $state('');
  // Moving a knot or changing palettes does not change the signal being measured.
  $effect(() => {
    bounds = null;
    issue = '';
    if (!domain || domain === 'fixed') return;
    const signal = getAbortSignal();
    const source = { collection, ...type && { class: type } };
    const update = (range: Extent | null) => { if (!signal.aborted) bounds = range; };
    const failed = (cause: unknown) => { if (!signal.aborted) issue = errorMessage(cause, 'Could not read the signal range.'); };
    if (recorded) {
      session.simulation.run?.watchExtent({
        target: source, field, magnitude, domain, active: () => active, signal, update, failed,
      });
    } else {
      session.case.ask('extent', { target: source, field, magnitude, state: currentState }, signal).then(update, failed);
    }
  });
  let palettes = $state(false);
  const write = (next: Encoding) => mappings.set(row, next);
  // The network's palette of the kind this reads: a deviation's diverging one, a magnitude's sequential one.
  const ownKind = $derived<ThemeColormap['kind']>(colormap && themeKind(colormap.colormap)
    || (centered ? 'diverging' : 'sequential'));
  const css = (map: unknown, direction = 'to right') =>
    colormapCss(drawnColormap(map, settings, dark) as Colormap, { ...fit, direction });
  const ownLabel = $derived(ownKind === 'diverging' ? 'Diverging palette' : 'Sequential palette');
  const paletteName = $derived(categories ? 'Distinct values' : isVoltage(colormap?.colormap) ? 'Voltage levels'
    : themeKind(colormap?.colormap) ? ownLabel
    : colormap ? paletteLabel(colormap.colormap as Colormap) : '');
  function paint(map: Colormap | ThemeColormap) {
    palettes = false;
    const categorical = typeof map === 'object' && 'colors' in map && map.kind === 'categorical';
    write({ ...colormap!, colormap: map, curve: categorical ? linearCurve([0, 1], 'shown', null) : colormap!.curve });
  }
  const custom = $derived(colormap && typeof colormap.colormap === 'object' && !categories && !isVoltage(colormap.colormap) && !themeKind(colormap.colormap)
    ? colormap.colormap as Colormap : null);
</script>

{#snippet signal()}
  <label class="signal">Signal
    <select value={measure.output} onchange={event => {
      const id = event.currentTarget.value;
      if (id !== measure.output) mappings.choose(row, id);
    }}>
      <button><selectedcontent></selectedcontent></button>
      {#each sources as group (group.label)}
        <optgroup label={group.label}>
          {#each group.items as option (option.id)}
            <option value={option.id} title={row.descriptions.get(option.id)}>{option.label}</option>
          {/each}
        </optgroup>
      {/each}
    </select>
  </label>
{/snippet}

<section class="body" aria-label={row.label}>
  {#if categories}
    {@render signal()}
    <fieldset class="c-options">
      <legend>Categories</legend>
      <div class="categories"><CategoryColors map={categories} numeric={!text} onchange={map => write({ ...colormap!, colormap: map })} /></div>
    </fieldset>
  {:else}
    {#key encoding.field}
      <CurveEditor {row} {signal} curve={encoding.curve} {bounds} baseHz={session.plan.document.details.baseHz}
        gradient={colormap ? css(colormap.colormap, 'to top') : undefined}
        onchange={curve => write({ ...encoding, curve })} />
    {/key}
    {#if issue}<span role="alert">{issue}</span>{/if}
  {/if}

  {#if colormap && !text}
    <details bind:open={palettes}>
      <summary>Colormap<small class="c-action__detail">{paletteName}</small></summary>
      {#if palettes}
        {#snippet choice(label: string, map: Colormap | ThemeColormap, checked: boolean)}
          <label class="c-action"><input type="radio" name={id + '-colormap'} {checked} onchange={() => paint(map)} /><span class="c-action__label">{label}</span><i class="c-ramp swatch" style:background={css(map)}></i></label>
        {/snippet}
        <div class="c-choice-group">
          <div class="c-options" role="group" aria-label="Network">
            {@render choice(ownLabel, { kind: ownKind }, !!themeKind(colormap.colormap))}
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
      {/if}
    </details>
  {/if}
</section>

<style>
  .body { flex: 1; min-height: 0; container-type: size; overflow: auto; overscroll-behavior: contain; display: grid; align-content: start; gap: var(--spacing-sm); padding: var(--spacing-md); grid-template-columns: minmax(0, 1fr); }
  .signal, summary { display: flex; align-items: center; gap: var(--spacing-sm); }
  .signal select { flex: 1; min-width: 0; }
  @container (max-width: 24rem) {
    .signal { display: grid; grid-template-columns: 7ch minmax(0, 1fr); }
  }
  details { border-top: 1px solid var(--color-border); padding-top: var(--spacing-sm); }
  summary { cursor: pointer; min-height: var(--control-height); }
  summary::after { content: ''; border: solid currentColor; border-width: 0 1.5px 1.5px 0; width: 6px; height: 6px; rotate: 45deg; margin-inline: var(--spacing-xs); }
  details[open] summary::after { rotate: 225deg; }
  .categories { display: grid; gap: var(--spacing-xs); }
  .swatch { flex: none; width: 56px; }
</style>
