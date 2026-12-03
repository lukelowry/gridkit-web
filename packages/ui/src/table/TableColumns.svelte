<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '../ui/Icon.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';
  import { filterChoices } from '../ui/filter.js';
  import { reorder } from '../ui/reorder.js';
  import type { TableColumn } from '../ui/table.js';

  let { columns, onshow, onmove, onreset }: {
    columns: readonly (TableColumn & { visible: boolean })[];
    onshow: (key: string, visible: boolean) => void;
    onmove: (key: string, target: string, after: boolean) => void;
    onreset: () => void;
  } = $props();
  let open = $state(false), query = $state(''), selected = $state('');
  let list = $state<HTMLOListElement>();
  const name = (column: TableColumn) => column.group ? `${column.group} ${column.label}` : column.label;
  const shown = $derived(filterChoices(columns, query, name));
  const index = $derived(Math.max(0, shown.findIndex(column => column.key === selected)));
  const current = $derived(shown[index]);
  async function place(key: string, target: string, after: boolean) {
    selected = key;
    onmove(key, target, after);
    // Moving a keyed node or disabling the last move button can drop native focus.
    await tick();
    if (open) list?.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(key)}"] .order`)?.focus({ preventScroll: true });
  }
  function step(amount: number) {
    const target = shown[index + amount];
    if (current && target) place(current.key, target.key, amount > 0);
  }
  function keydown(event: KeyboardEvent) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    step(event.key === 'ArrowUp' ? -1 : 1);
  }
</script>

<Popover label="Columns" align="end" onopen={() => { query = ''; selected = ''; open = true; }} onclose={() => { open = false; }}>
  {#snippet trigger(id)}
    <button type="button" class="c-icon-btn" aria-label="Columns" title="Columns" aria-haspopup="dialog" popovertarget={id}><Icon name="columns" /></button>
  {/snippet}
  {#snippet children()}
    {#if open}
      <PickerPanel label="Find columns" search={columns.length > 6} bind:query empty={!shown.length}
        emptyText={query.trim() ? 'No matching columns.' : 'No adjustable columns.'}>
        {#snippet header()}
          <h2>Columns</h2>
          <div class="c-toolbar__group" role="group" aria-label="Column actions">
            <button type="button" class="c-icon-btn" aria-label="Move column up" title="Move selected column up" disabled={index === 0} onclick={() => step(-1)}><Icon name="up" /></button>
            <button type="button" class="c-icon-btn" aria-label="Move column down" title="Move selected column down" disabled={index >= shown.length - 1} onclick={() => step(1)}><Icon name="chevron" /></button>
            <button type="button" class="c-icon-btn" aria-label="Reset columns" title="Reset columns" onclick={onreset}><Icon name="undo" /></button>
          </div>
        {/snippet}
        <ol aria-label="Column order" bind:this={list} {@attach node => reorder(node, place)}>
          {#each shown as column (column.key)}
            <li data-key={column.key} class:selected={current?.key === column.key}>
              <button type="button" class="c-icon-btn visibility" aria-label={`Show ${name(column)}`} aria-pressed={column.visible}
                title={`${column.visible ? 'Hide' : 'Show'} ${name(column)}`} onclick={() => { selected = column.key; onshow(column.key, !column.visible); }}>
                <Icon name={column.visible ? 'visible' : 'hidden'} />
              </button>
              <button type="button" class="c-action order" aria-label={`Reorder ${name(column)}`} aria-pressed={current?.key === column.key}
                title={`Reorder ${name(column)}. Drag the grip or use Up and Down.`} aria-keyshortcuts="ArrowUp ArrowDown"
                onfocus={() => { selected = column.key; }} onclick={() => { selected = column.key; }} onkeydown={keydown}>
                <span class="column-name">{column.label}</span>
                {#if column.group}<small>{column.group}</small>{/if}
                <span class="grip" data-grip><Icon name="grip" /></span>
              </button>
            </li>
          {/each}
        </ol>
      </PickerPanel>
    {/if}
  {/snippet}
</Popover>

<style>
  ol { list-style: none; margin: 0; padding: 0; }
  li { position: relative; display: flex; align-items: center; border-radius: var(--radius-sm); }
  li:hover { background: var(--color-row-hover); }
  li.selected { background: var(--color-selected); color: var(--color-primary-text); }
  .order { flex: 1; padding: 0 0 0 var(--spacing-xs); gap: var(--spacing-xs); }
  .order, .visibility { background: transparent; border-color: transparent; }
  .visibility[aria-pressed] { background: transparent; border-color: transparent; color: inherit; }
  .visibility[aria-pressed="false"], small, .grip { color: var(--color-text-3); }
  .column-name, small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  small { margin-inline-start: auto; font: var(--type-caption); }
  .grip { display: grid; place-items: center; flex: none; margin-inline-start: auto; width: var(--control-height); height: var(--control-height); cursor: grab; touch-action: none; user-select: none; }
  small + .grip { margin-inline-start: 0; }
  li:global([data-dragging]) .grip { cursor: grabbing; }
  li:global([data-drop])::after { content: ''; position: absolute; inset-inline: var(--spacing-xs); height: 2px; background: var(--color-primary-text); pointer-events: none; }
  li:global([data-drop="before"])::after { top: 0; }
  li:global([data-drop="after"])::after { bottom: 0; }
  @media (forced-colors: active) { li.selected { outline: 1px solid Highlight; outline-offset: -1px; } li:global([data-drop])::after { background: Highlight; forced-color-adjust: none; } }
</style>
