<script lang="ts">
  import { fixedExtent, identityRamp, type Extent } from 'workspace';
  import { getSession } from '../../context.js';
  import MappingSection from './MappingSection.svelte';
  import MappingPopover from './MappingPopover.svelte';
  import ScaleDialog from './ScaleDialog.svelte';
  import MappingLabel from './MappingLabel.svelte';

  let { ready, colorDomain }: { colorDomain: (mark: string) => Extent | null; ready: boolean } = $props();
  const session = getSession(), { mappings } = session;
  const groups = $derived(mappings.groups.filter(group => group.scales.length));
  const currentState = $derived(session.plan.state?.id ?? null);
  let editing = $state('');
  const group = $derived(groups.find(item => item.scales.some(row => row.key === editing)));
  const selected = $derived(group?.scales.find(row => row.key === editing));
  async function fixedRange() {
    const row = selected!, { scale } = row, { encoding, recorded } = scale;
    let bounds: Extent | null = null;
    if (!recorded) {
      bounds = await session.case.ask('extent', { target: group!.mark.target, field: encoding.field,
        magnitude: encoding.magnitude, state: currentState });
    } else if (row.path === 'color' && encoding.kind === 'colormap' && encoding.curve.domain === 'all'
      && encoding.curve.interpolation === 'linear' && identityRamp(encoding.curve)) {
      bounds = colorDomain(row.mark);
    }
    return fixedExtent(scale, bounds, session.plan.document.details.baseHz);
  }
</script>

<MappingPopover kind="Scales" disabled={!ready || !groups.length}>
  {#snippet children(close)}
    {#if ready}
      {#each groups as section (section.mark.id)}
        <MappingSection title={section.name + ' Scales'}>
          {#each section.scales as row (row.key)}
            <button type="button" class="c-action" data-picker-choice aria-haspopup="dialog"
              onclick={() => { close(); editing = row.key; }}>
              <MappingLabel {row} />
            </button>
          {/each}
        </MappingSection>
      {/each}
    {/if}
  {/snippet}
</MappingPopover>

{#if selected && group}
  <ScaleDialog row={selected} {fixedRange} onclose={() => editing = ''}
    samples={() => session.case.ask('categories', { target: group.mark.target, field: selected.scale.measure.output, state: currentState })} />
{/if}
