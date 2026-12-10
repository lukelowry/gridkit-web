<script lang="ts">
  import type { CaseDocument, State } from '@gridkit/library';
  import { targetKey, type ElementTarget } from '@gridkit/library';
  import { entryOf, type Entry } from '../domain/entries.js';
  import type { TableName } from '../preferences/definitions.js';
  import type { TableSettings } from './settings.svelte.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import { derivedOutput, type Derived } from '../simulation/derived.js';
  import { sampledName } from '../domain/signals.js';
  import type { TableSource, TableSort } from '../ui/table.js';
  import { inspectedStates, queries } from '../app/case-queries.js';
  import type { RunValues } from '../simulation/values.svelte.js';
  import VirtualTable from '../ui/VirtualTable.svelte';
  import ColumnMenu from './ColumnMenu.svelte';
  import { columnsOf, type Columns, type ElementColumn } from './rows.js';

  let { document, name, label, state: initial, frame, target, columns: of, selected, preferences, settings, query = '', onresults, onselect, onopen, onmenu }: {
    /** The table shown, whose column choices it keeps, and its name to assistive technology. */
    document: CaseDocument; name: TableName; label: string;
    state: State | null; frame: RunValues | null;
    /** The class it shows, or null for every class. */
    target: ElementTarget | null;
    /** What it shows of one class. */
    columns: Columns;
    selected: Entry | null; settings: TableSettings; preferences: PreferencesState; query?: string;
    onresults: (total: number) => void;
    onselect: (entry: Entry | null) => void;
    onopen: (entry: Entry) => void;
    onmenu: (entry: Entry, at: { readonly x: number; readonly y: number }) => void;
  } = $props();
  let table = $state<VirtualTable>();
  const owner = $derived(queries.get(document)!);
  export function classes() { return owner.summary.classes; }
  const key = $derived(target ? targetKey(target) : '');
  const group = $derived(owner.summary.classes.find(item => item.key === key));
  const available = $derived(columnsOf(!!group?.named, target, of));
  const saved = $derived(settings.get(key));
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
  const calculation = (column: ElementColumn) => derivedOutput(sampledName(column.field?.id ?? column.key) ?? '');
  const visible = $derived([...available.filter(column => column.key === 'class'), ...ordered.filter(column => column.visible)]
    .map(column => calculation(column) ? { ...column, menu: true } : column));
  const installed = $derived(name === 'state' ? owner.ask('frame', { frame }) : undefined);
  const source = $derived.by<TableSource>(() => {
    const read = { name, target, keys: visible.map(column => column.key), state: initial ? inspectedStates.get(initial)?.id ?? null : null };
    const ready = installed, client = owner;
    return {
      async window(query, sort, offset, limit, signal) {
        await ready;
        return client.ask('window', { ...read, query, sort, offset, limit }, signal);
      },
      async locate(id, query, sort, signal) {
        await ready;
        return client.ask('locate', { ...read, query, sort, id }, signal);
      },
    };
  });
  function lookup(id: string) {
    const row = document.get(id);
    return row && entryOf(document, row);
  }
  const caption = $derived(group?.display ?? 'All classes');
  const sort = $derived<TableSort | null>(savedSort && (savedSort.key === 'id' || visible.some(column => column.key === savedSort.key))
    ? { column: savedSort.key === 'id' ? null : visible.findIndex(column => column.key === savedSort.key), dir: savedSort.dir } : null);

  let menu = $state.raw<{ label: string; output: Derived; at: { x: number; y: number } } | null>(null);
  function columnMenu(key: string, at: { x: number; y: number }) {
    const column = visible.find(item => item.key === key), output = column && calculation(column);
    if (output) menu = { at, output, label: column.label + ' column options' };
  }
  export function controls() { return { columns: ordered, show, move, reset: () => settings.set(key, { columns: [], widths: {} }) }; }
  export function focus() { table?.focus(); }
  function show(column: string, visible: boolean) {
    settings.set(key, { columns: ordered.map(item => ({ key: item.key, visible: item.key === column ? visible : item.visible })) });
  }
  function move(column: string, target: string, after: boolean) {
    const item = ordered.find(item => item.key === column);
    const next = ordered.filter(item => item.key !== column);
    const at = next.findIndex(item => item.key === target);
    if (!item || at < 0) return;
    next.splice(at + Number(after), 0, item);
    settings.set(key, { columns: next.map(({ key, visible }) => ({ key, visible })) });
  }
</script>

<section class="element-table" aria-label={label} style:--table-row-height={preferences.value.tableDensity === 'comfortable' ? '40px' : '32px'}>
  <VirtualTable id="case-elements" bind:this={table} {source} columns={visible} identity={{ label: 'ID', width: 96 }} label={caption} {query}
    resetKey={name + key}
    bind:widths={() => saved.widths, widths => settings.set(key, { widths })}
    emptyText={query.trim() ? 'No matching elements.' : 'No elements in this class.'}
    {onresults} oncolumnmenu={columnMenu}
    onopen={id => { const entry = lookup(id); if (entry) onopen(entry); }}
    onmenu={(id, at) => { const entry = lookup(id); if (entry) onmenu(entry, at); }}
    bind:sort={() => sort, next => settings.set(key, {
      sort: next ? { key: next.column === null ? 'id' : visible[next.column]!.key, dir: next.dir } : null,
    })}
    bind:selected={() => selected?.id ?? null, id => onselect((id === null ? undefined : lookup(id)) ?? null)} />
  {#if menu}
    {@const shown = menu}
    {#key shown}<ColumnMenu {document} {...shown} onclose={() => { if (menu === shown) menu = null; }} />{/key}
  {/if}
</section>

<style>
  .element-table { display: flex; flex: 1; min-height: 0; }
</style>
