<script lang="ts">
  import { colormapCss, type Colormap } from 'latkit';
  import type { CaseMappings } from '../app/session.svelte.js';
  import { bases, measureOf, measureUnit } from '../domain/measure.js';
  import type { RunSession } from '../simulation/run.svelte.js';
  import { sampledName } from '../simulation/sampled.js';
  import { scaleTicks, type ColorScale } from '../ui/ramps.js';
  import { isDark, rgbOf } from '../ui/color.js';
  import Flyout from '../ui/Flyout.svelte';
  import MappingPopover from './MappingPopover.svelte';
  import { drawnColormap } from './defaults.js';
  import { propertyGroups, scaled, type PropertyRow } from './mappings.js';
  import { categoryExamples } from './numeric.js';
  import type { NetworkPlan } from './plan.js';
  import ScalePanel, { spanName } from './ScalePanel.svelte';

  // How the network's mappings span what they read. Each mark drawn, the one on top first, lists the properties that read a
  // column through a scale or a colormap, or a run's output as it is; each opens what can be set of it beside it. Its ramps are
  // latkit's, drawn once the network view is `ready`.
  let { plan, run, mappings, ready, scale }: { plan: NetworkPlan; run: RunSession | null; mappings: CaseMappings; ready: boolean; scale: ColorScale | null } = $props();
  const { settings } = $derived(plan);
  const groups = $derived(propertyGroups(plan, mappings.options, run?.outputsByTarget ?? null).flatMap(group => {
    const rows = group.rows.flatMap(row => { const encoding = scaled(row, row.value); return encoding ? [{ row, encoding }] : []; });
    return rows.length ? [{ ...group, rows }] : [];
  }));
  const fit = $derived({ background: settings.networkBackground || String(plan.theme.background),
    contrast: Math.max(plan.highContrast ? 7 : 1, settings.networkContrast) });
  const dark = $derived(rgbOf(fit.background) ? isDark(fit.background) : plan.theme.base === 'dark');

  /** What a row reads and over what, named in its tooltip. */
  function summary({ row, encoding }: { row: PropertyRow; encoding: NonNullable<ReturnType<typeof scaled>> }) {
    const { output, basis } = measureOf(encoding.field), unit = measureUnit(row.signals.find(field => field.id === output)?.unit, basis);
    const span = encoding.kind === 'field' ? '' : spanName(encoding.domain, sampledName(output) !== null, unit);
    const map = encoding.kind === 'colormap' ? drawnColormap(encoding.colormap, settings, dark) as Colormap : null;
    return { map, span: encoding.kind === 'scale' ? span : encoding.kind === 'field' ? bases[basis].label : '',
      title: [output, basis !== 'value' && bases[basis].label, encoding.kind !== 'field' && encoding.magnitude && 'Absolute value',
        map && typeof map === 'object' && map.kind === 'categorical' ? 'Distinct values' : span].filter(Boolean).join(', ') };
  }
</script>

<MappingPopover kind="Scales" disabled={!ready || !groups.length}>
  {#if ready}
    {#each groups as group (group.mark.id)}
      <div class="c-choice-group" role="group" aria-label={group.name}>
        <p class="c-choice-label">{group.name}</p>
        {#each group.rows as scaledRow (scaledRow.row.key)}
          {@const { row, encoding } = scaledRow}
          {@const shown = summary(scaledRow)}
          <Flyout label={row.label} width={280} data-picker-choice title={shown.title}>
            <span class="c-action__label">{row.name}</span>
            {#if shown.map}<i class="c-ramp swatch" style:background={colormapCss(shown.map, fit)}></i>{:else}<small class="c-action__detail">{shown.span}</small>{/if}
            {#snippet panel()}
              <ScalePanel {row} {encoding} {settings} {fit} {dark} onchange={node => mappings.set(group.mark.id, row.path, node)}
                samples={() => categoryExamples(plan.document, group.mark.target, measureOf(encoding.field).output, plan.state)} />
            {/snippet}
          </Flyout>
        {/each}
      </div>
    {/each}
  {/if}
  {#snippet footer()}
    {#if scale}
      <div class="color-scale">
        <span class="property-label">{scale.name}</span>
        <i class="c-ramp" style:background={colormapCss(scale.map, scale.fit)}></i>
        <div class="ticks">{#each scaleTicks(scale.map, scale.domain, scale.signed) as tick (tick.at)}<span style:--at={tick.at}>{tick.text}</span>{/each}</div>
      </div>
    {/if}
  {/snippet}
</MappingPopover>

<style>
  .color-scale { display: grid; gap: var(--spacing-xs); padding: var(--spacing-sm); border-bottom: 1px solid var(--color-border); }
  .ticks { position: relative; height: 1.1rem; color: var(--color-text-3); font: var(--type-caption); font-variant-numeric: tabular-nums; }
  /* Each value centers under its place, the ends held inside the ramp. */
  .ticks span { position: absolute; left: calc(var(--at) * 100%); transform: translateX(calc(var(--at) * -100%)); white-space: nowrap; }
  .swatch { flex: none; width: 56px; }
</style>
