<script lang="ts">
  import { colormapCss, type Colormap } from 'latkit';
  import {
    bases, drawnColormap, scaleTicks, type ColorScale, type ScaledProperty,
  } from '@gridkit/workspace';
  import { getSession } from '../../context.js';
  import ScaleRow from './ScaleRow.svelte';
  import MappingSection from './MappingSection.svelte';
  import MappingPopover from './MappingPopover.svelte';
  import ScalePanel, { spanName } from './ScalePanel.svelte';

  // How the network's mappings span what they read. Each mark drawn, the one on top first, lists the properties that read a
  // column through a scale or a colormap, or a run's output as it is; each opens what can be set of it beside it. Its ramps are
  // latkit's, drawn once the network view is `ready`.
  let { ready, scale }: { ready: boolean; scale: ColorScale | null } = $props();
  const session = getSession(), { mappings } = session;
  const groups = $derived(mappings.groups.filter(group => group.scales.length));
  const { settings, fit, dark, state } = $derived(session.plan);

  /** What a row reads and over what, named in its tooltip. */
  function summary(row: ScaledProperty) {
    const { encoding, measure: { output, basis }, unit, recorded } = row.scale;
    const span = encoding.kind === 'field' ? '' : spanName(encoding.domain, !!recorded, unit);
    const map = encoding.kind === 'colormap' ? drawnColormap(encoding.colormap, settings, dark) as Colormap : null;
    return { map, span: encoding.kind === 'scale' ? span : encoding.kind === 'field' ? bases[basis].label : '',
      title: [row.signalLabel(output), basis !== 'value' && bases[basis].label, encoding.kind !== 'field' && encoding.magnitude && 'Absolute value',
        map && typeof map === 'object' && map.kind === 'categorical' ? 'Distinct values' : span].filter(Boolean).join(', ') };
  }
</script>

<MappingPopover kind="Scales" disabled={!ready || !groups.length}>
  {#if ready}
    {#each groups as group (group.mark.id)}
      <MappingSection title={group.name + ' Scales'}>
        {#each group.scales as row (row.key)}
          {@const shown = summary(row)}
          <ScaleRow name={row.name} label={row.label} title={shown.title} detail={shown.span}
            swatch={shown.map ? colormapCss(shown.map, fit) : undefined}>
            <ScalePanel {row} {settings} {fit} {dark}
              samples={() => session.case!.ask('categories', { target: group.mark.target, field: row.scale.measure.output, state: state?.id ?? null })} />
          </ScaleRow>
        {/each}
      </MappingSection>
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
</style>
