<script lang="ts">
  import { tick } from 'svelte';
  import { mark } from 'ui';
  import Icon from 'ui/Icon.svelte';
  import IconButton from 'ui/IconButton.svelte';
  import Menu from 'ui/Menu.svelte';
  import MappingEditor from './MappingEditor.svelte';
  import MappingField from './MappingField.svelte';
  import MappingLabel from './MappingLabel.svelte';
  import type { Look } from './palettes.js';
  import { mappingMark, monitoredNext, signalMenu, type MappingRow } from './rows.js';

  let { row, look }: { row: MappingRow; look: Look } = $props();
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
    <summary class="c-action" title={next} aria-describedby={next && id} {@attach mark(mappingMark(row.key))}>
      <Icon name="chevron" /><MappingLabel {row} />
    </summary>
    {#if open}
      <section aria-label={row.label}>
        <MappingField label="Signal">
          <Menu label={row.label} groups={signalMenu(row)}>
            {#snippet trigger(popup, expanded)}
              <button type="button" class="c-select" aria-label={'Signal: ' + reads} title={reads} aria-haspopup="menu" aria-expanded={expanded}
                popovertarget={popup} {@attach mark(mappingMark(row.key))}><span>{reads}</span></button>
            {/snippet}
          </Menu>
        </MappingField>
        {#if row.mapping && ('curve' in row.mapping || row.mapping.kind === 'series')}<MappingEditor {row} mapping={row.mapping} {look} />{/if}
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
  @media (hover: hover) and (not (any-pointer: coarse)) { .mapping:not(:hover, :focus-within) > :global(.remove) { opacity: 0; } }
  .mapping > :global(.remove:is(:hover, :focus-visible)) { color: var(--color-text-1); }
  section {
    display: grid; max-width: 34rem;
    padding: var(--spacing-2xs) var(--spacing-sm) var(--spacing-md) calc(var(--option-icon-size) + var(--spacing-sm) + var(--spacing-compact));
    container: mapping / inline-size;
  }
</style>
