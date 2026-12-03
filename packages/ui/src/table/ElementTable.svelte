<script lang="ts">
  import type { CaseDocument } from '@gridkit/library';
  import { targetKey, type ElementTarget } from '@gridkit/library';
  import type { Entry } from '../domain/entries.js';
  import type { TableName } from '../preferences/definitions.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import { frequencySignal, type FrequencySignal } from '../simulation/frequency.js';
  import { sampledName } from '../simulation/sampled.js';
  import type { TableSort } from '../ui/table.js';
  import VirtualTable from '../ui/VirtualTable.svelte';
  import ColumnMenu from './ColumnMenu.svelte';
  import { classesOf, columnsOf, tableSource, type Columns, type ElementColumn } from './rows.js';

  let { document, name, label, entries, target, columns: of, selected, preferences, active, query = '', onresults, onselect, onopen, onmenu }: {
    /** The table shown, whose column choices it keeps, and its name to assistive technology. */
    document: CaseDocument; name: TableName; label: string;
    entries: readonly Entry[];
    /** The class it shows, or null for every class. */
    target: ElementTarget | null;
    /** What it shows of one class. */
    columns: Columns;
    selected: Entry | null; preferences: PreferencesState; active: boolean; query?: string;
    onresults: (total: number) => void;
    onselect: (entry: Entry | null) => void;
    onopen: (entry: Entry) => void;
    onmenu: (entry: Entry, at: { readonly x: number; readonly y: number }) => void;
  } = $props();
  let table = $state<VirtualTable>();
  // A hidden table keeps the entries it last showed, so edits elsewhere cost it nothing, and catches up once shown.
  let last: readonly Entry[] = [];
  const shown = $derived.by(() => active ? (last = entries) : last);
  const key = $derived(target ? targetKey(target) : '');
  const matching = $derived(key ? shown.filter(entry => targetKey(entry) === key) : shown);
  const available = $derived(columnsOf(matching, target, of));
  const saved = $derived(preferences.table(name, key));
  const choices = $derived(saved.columns);
  const savedSort = $derived(saved.sort);
  const ordered = $derived.by(() => {
    const remaining = new Map(available.filter(column => column.key !== 'class').map(column => [column.key, column]));
    const ordered = [];
    for (const { key, visible } of choices) {
      const column = remaining.get(key);
      if (column) {
        ordered.push({ ...column, visible });
        remaining.delete(key);
      }
    }
    return [...ordered, ...Array.from(remaining.values(), column => ({ ...column, visible: !column.availableOnly }))];
  });
  // A calculated column has a menu, saying how it is calculated.
  const calculation = (column: ElementColumn) => frequencySignal(sampledName(column.field?.id ?? column.key) ?? '');
  const visible = $derived([...available.filter(column => column.key === 'class'), ...ordered.filter(column => column.visible)]
    .map(column => calculation(column) ? { ...column, menu: true } : column));
  const source = $derived(tableSource(matching, visible));
  const byId = $derived(new Map(shown.map(entry => [entry.id, entry])));
  const caption = $derived(classesOf(shown).find(item => item.key === key)?.display ?? 'All classes');
  const sort = $derived<TableSort | null>(savedSort && (savedSort.key === 'id' || visible.some(column => column.key === savedSort.key))
    ? { column: savedSort.key === 'id' ? null : visible.findIndex(column => column.key === savedSort.key), dir: savedSort.dir } : null);

  let menu = $state.raw<{ label: string; signal: FrequencySignal; at: { x: number; y: number } } | null>(null);
  function columnMenu(key: string, at: { x: number; y: number }) {
    const column = visible.find(item => item.key === key), signal = column && calculation(column);
    if (signal) menu = { at, signal, label: column.label + ' column options' };
  }
  export function controls() { return { columns: ordered, show, move, reset: () => preferences.setTable(name, key, { columns: [], widths: {} }) }; }
  export function focus() { table?.focus(); }
  function show(column: string, visible: boolean) {
    preferences.setTable(name, key, { columns: ordered.map(item => ({ key: item.key, visible: item.key === column ? visible : item.visible })) });
  }
  function move(column: string, target: string, after: boolean) {
    const item = ordered.find(item => item.key === column);
    const next = ordered.filter(item => item.key !== column);
    const at = next.findIndex(item => item.key === target);
    if (!item || at < 0) return;
    next.splice(at + Number(after), 0, item);
    preferences.setTable(name, key, { columns: next.map(({ key, visible }) => ({ key, visible })) });
  }
</script>

<section class="element-table" aria-label={label} style:--table-row-height={preferences.value.tableDensity === 'comfortable' ? '40px' : '32px'}>
  <VirtualTable id="case-elements" bind:this={table} {source} columns={visible} identity={{ label: 'ID', width: 96 }} label={caption} {query}
    resetKey={name + key} retainSelection={!active}
    bind:widths={() => saved.widths, widths => preferences.setTable(name, key, { widths })}
    emptyText={query.trim() ? 'No matching elements. Clear the search or choose another class.' : 'No elements in this class.'}
    {onresults} oncolumnmenu={columnMenu}
    onopen={id => { const entry = byId.get(id); if (entry) onopen(entry); }}
    onmenu={(id, at) => { const entry = byId.get(id); if (entry) onmenu(entry, at); }}
    bind:sort={() => sort, next => preferences.setTable(name, key, {
      sort: next ? { key: next.column === null ? 'id' : visible[next.column]!.key, dir: next.dir } : null,
    })}
    bind:selected={() => selected?.id ?? null, id => onselect((id === null ? undefined : byId.get(id)) ?? null)} />
  {#if menu && active}
    {@const shown = menu}
    {#key shown}<ColumnMenu {document} {...shown} onclose={() => { if (menu === shown) menu = null; }} />{/key}
  {/if}
</section>

<style>
  .element-table { display: flex; flex: 1; min-height: 0; }
</style>
