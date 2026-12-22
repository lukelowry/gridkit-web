<script lang="ts">
  import { tick } from 'svelte';
  import { hasScale, mappingTarget, type MappingRow as Row } from 'workspace';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import Menu from '../ui/Menu.svelte';
  import { tutorial } from '../ui/tutorial.js';
  import MappingEditor from './MappingEditor.svelte';
  import MappingField from './MappingField.svelte';
  import MappingLabel from './MappingLabel.svelte';
  import { monitoredNext, signalGroups } from './signals.js';

  let { row }: { row: Row } = $props();
  const id = $props.id();
  let open = $state(false), item: HTMLElement;
  const next = $derived(row.nextRun.length ? monitoredNext(row.nextRun) : undefined);
  const reads = $derived(row.reads.map(read => row.signalLabel(read.output)).join(', '));
  async function remove() {
    // Monitor's properties stay and read their default. The network's go, and focus moves to a neighbor or the heading's add.
    const near = [item, item.nextElementSibling, item.previousElementSibling];
    row.remove!();
    await tick();
    near.find(node => node?.isConnected)?.querySelector<HTMLElement>('summary, button')?.focus({ preventScroll: true });
  }
</script>

<div class="mapping" bind:this={item}>
  <details class="c-details" bind:open>
    <summary class="c-action" title={next} aria-describedby={next && id} {@attach tutorial(mappingTarget(row.key))}>
      <Icon name="chevron" /><MappingLabel {row} />
    </summary>
    {#if open}
      <section aria-label={row.label}>
        <MappingField label="Signal">
          <Menu label={row.label} groups={signalGroups(row)}>
            {#snippet trigger(popup, expanded)}
              <button type="button" class="c-select" aria-label={'Signal: ' + reads} title={reads} aria-haspopup="menu" aria-expanded={expanded}
                popovertarget={popup} {@attach tutorial(mappingTarget(row.key))}><span>{reads}</span></button>
            {/snippet}
          </Menu>
        </MappingField>
        {#if hasScale(row)}<MappingEditor {row} />{/if}
      </section>
    {/if}
  </details>
  {#if next}<span {id} class="sr-only">{next}.</span>{/if}
  {#if row.remove}
    <IconButton class="remove" icon="close" label={'Remove mapping, ' + row.label} title="Remove mapping" onclick={remove} />
  {/if}
</div>

<style>
  .mapping { position: relative; min-width: 0; }
  summary { font: var(--type-control); padding-inline-end: calc(var(--control-height) + var(--spacing-xs)); }
  details[open] > summary { font: var(--type-label); }
  .mapping > :global(.remove) { position: absolute; inset: 0 0 auto auto; color: var(--color-text-3); }
  .mapping > :global(.remove:is(:hover, :focus-visible)) { color: var(--color-text-1); }
  section {
    display: grid; gap: var(--spacing-xs); max-width: 34rem;
    padding: var(--spacing-2xs) var(--spacing-xs) var(--spacing-md) calc(var(--option-icon-size) + var(--spacing-sm) + var(--spacing-compact));
    container: mapping / inline-size;
  }
</style>
