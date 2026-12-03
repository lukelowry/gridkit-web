<script lang="ts">
  import { targetKey, type ElementTarget } from '@gridkit/library';
  import type { Entry } from '../domain/entries.js';
  import type { TableName } from '../preferences/definitions.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import type { TableSort } from '../ui/table.js';
  import VirtualTable from '../ui/VirtualTable.svelte';
  import { classesOf, columnsOf, tableSource, type Columns } from './rows.js';

  let { name, label, entries, target, columns: of, selected, preferences, active, query = '', onresults, onselect, onopen, onmenu }: {
    /** The table shown, whose column choices it keeps, and its name to assistive technology. */
    name: TableName; label: string;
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
  const ordered = $derived([
    ...saved.columns.filter(column => column.key !== 'class' && available.some(item => item.key === column.key)),
    ...available.filter(column => column.key !== 'class' && !saved.columns.some(item => item.key === column.key))
      .map(column => ({ ...column, visible: true })),
  ].map(column => ({ ...available.find(item => item.key === column.key)!, ...column })));
  const visible = $derived([...available.filter(column => column.key === 'class'), ...ordered.filter(column => column.visible)]);
  const source = $derived(tableSource(matching, visible));
  const byId = $derived(new Map(shown.map(entry => [entry.id, entry])));
  const caption = $derived(classesOf(shown).find(item => item.key === key)?.display ?? 'All classes');
  const sort = $derived<TableSort | null>(saved.sort && (saved.sort.key === 'id' || visible.some(column => column.key === saved.sort!.key))
    ? { column: saved.sort.key === 'id' ? null : visible.findIndex(column => column.key === saved.sort!.key), dir: saved.sort.dir } : null);

  export function controls() { return { columns: ordered, update, move, reset: () => preferences.setTable(name, key, { columns: [] }) }; }
  export function focus() { table?.focus(); }
  function update(column: string, patch: { width?: number; visible?: boolean }) {
    preferences.setTable(name, key, { columns: ordered.map(item => item.key === column ? { ...item, ...patch } : item) });
  }
  function move(column: string, direction: number) {
    const next = [...ordered], index = next.findIndex(item => item.key === column);
    next.splice(index + direction, 0, next.splice(index, 1)[0]!);
    preferences.setTable(name, key, { columns: next });
  }
</script>

<section class="element-table" aria-label={label} style:--table-row-height={preferences.value.tableDensity === 'comfortable' ? '40px' : '32px'}>
  <VirtualTable id="case-elements" bind:this={table} {source} columns={visible} identity={{ label: 'ID', width: 96 }} label={caption} {query}
    resetKey={key} retainSelection={!active}
    emptyText={query.trim() ? 'No matching elements. Clear the search or choose another class.' : 'No elements in this class.'}
    {onresults}
    onopen={id => { const entry = byId.get(id); if (entry) onopen(entry); }}
    onmenu={(id, at) => { const entry = byId.get(id); if (entry) onmenu(entry, at); }}
    bind:sort={() => sort, next => preferences.setTable(name, key, {
      sort: next ? { key: next.column === null ? 'id' : visible[next.column]!.key, dir: next.dir } : null,
    })}
    bind:selected={() => selected?.id ?? null, id => onselect((id === null ? undefined : byId.get(id)) ?? null)} />
</section>

<style>
  .element-table { display: flex; flex: 1; min-height: 0; }
</style>
