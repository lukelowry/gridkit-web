<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '../ui/Icon.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';
  import { filterChoices } from '../ui/filter.js';
  import { reorder } from '../ui/reorder.js';
  import { pinnedName, sampledName, signalChoices, type TableColumn } from 'workspace';
  import { getSession } from '../context.js';
  import SubmenuRow from '../ui/SubmenuRow.svelte';

  let { columns, onshow, onmove, onreset }: {
    columns: readonly (TableColumn & { visible: boolean })[];
    onshow: (key: string, visible: boolean) => void;
    onmove: (key: string, target: string, after: boolean) => void;
    onreset: () => void;
  } = $props();
  let open = $state(false), query = $state(''), selected = $state('');
  let list = $state<HTMLOListElement>();
  const name = (column: TableColumn) => column.group ? `${column.group} ${column.label}` : column.label;
  const session = getSession();
  // Keep visible columns in drag order. Search still reaches every source directly.
  const grouped = $derived(!query.trim() && columns.some(column => pinnedName(column.key)));
  const shown = $derived(filterChoices(grouped ? columns.filter(column => column.visible || !sampledName(column.key)) : columns, query, name));
  const signals = $derived(grouped ? signalChoices(columns.filter(column => sampledName(column.key)), column => column.key,
    column => ({ label: column.label, checked: column.visible, toggles: true, run: () => onshow(column.key, !column.visible) }),
    session.simulation.run?.solverNames) : []);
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

<Popover label="Columns" width={280} align="end" onopen={() => { query = ''; selected = ''; open = true; }} onclose={() => { open = false; }}>
  {#snippet trigger(id)}
    <button type="button" class="c-icon-btn" aria-label="Columns" title="Columns" aria-haspopup="dialog" popovertarget={id}><Icon name="columns" /></button>
  {/snippet}
  {#snippet children()}
    {#if open}
      <PickerPanel label="Find columns" search={columns.length > 6} bind:query empty={!shown.length && !signals.length}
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
            <li class="c-action" data-key={column.key} data-current={current?.key === column.key ? '' : undefined}>
              <button type="button" class="c-icon-btn visibility" aria-label={`Show ${name(column)}`} aria-pressed={column.visible}
                title={`${column.visible ? 'Hide' : 'Show'} ${name(column)}`} onclick={() => { selected = column.key; onshow(column.key, !column.visible); }}>
                <Icon name={column.visible ? 'visible' : 'hidden'} />
              </button>
              <button type="button" class="order" aria-label={`Reorder ${name(column)}`} aria-pressed={current?.key === column.key}
                title={`Reorder ${name(column)}. Drag the grip or use Up and Down.`} aria-keyshortcuts="ArrowUp ArrowDown"
                onfocus={() => { selected = column.key; }} onclick={() => { selected = column.key; }} onkeydown={keydown}>
                <span class="column-name">{column.label}</span>
                {#if column.group}<small class="c-action__detail">{column.group}</small>{/if}
                <span class="grip" data-grip><Icon name="grip" /></span>
              </button>
            </li>
          {/each}
        </ol>
        {#each signals as group (group.label)}
          <SubmenuRow label={group.label} groups={[group.items]}>
            <span class="c-action__label">{group.label}</span>
          </SubmenuRow>
        {/each}
      </PickerPanel>
    {/if}
  {/snippet}
</Popover>

<style>
  ol { list-style: none; margin: 0; padding: 0; }
  li { position: relative; padding-block: 0; }
  .order { display: flex; align-items: center; gap: inherit; flex: 1; min-width: 0; padding: 0; font: inherit; text-align: left; }
  .order, .visibility { background: transparent; border-color: transparent; }
  .visibility[aria-pressed] { background: transparent; border-color: transparent; color: inherit; }
  .visibility[aria-pressed="false"], .grip { color: var(--color-text-3); }
  .column-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .grip { display: grid; place-items: center; flex: none; margin-inline-start: auto; width: var(--control-height); height: var(--control-height); cursor: grab; touch-action: none; user-select: none; }
  small + .grip { margin-inline-start: 0; }
  li:global([data-dragging]) .grip { cursor: grabbing; }
  li:global([data-drop])::after { content: ''; position: absolute; inset-inline: var(--spacing-xs); height: 2px; background: var(--color-primary-text); pointer-events: none; }
  li:global([data-drop="before"])::after { top: 0; }
  li:global([data-drop="after"])::after { bottom: 0; }
  @media (forced-colors: active) { li:global([data-drop])::after { background: Highlight; forced-color-adjust: none; } }
</style>
