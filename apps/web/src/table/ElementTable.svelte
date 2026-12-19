<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { targetKey } from 'formats';
  import {
    columnsOf, derivedOutput, entryOf, outputMeasure, pinnedName, sampledName, viewLabels, type Derived, type ElementColumn, type TableName, type TableSort,
  } from 'workspace';
  import { getSession, getWorkspace } from '../context.js';
  import { focusable } from '../page.js';
  import VirtualTable from '../ui/VirtualTable.svelte';
  import ColumnMenu from './ColumnMenu.svelte';

  let { name, onresults }: {
    /** The table shown, whose column choices it keeps. */
    name: TableName;
    onresults: (total: number) => void;
  } = $props();
  const workspace = getWorkspace(), session = getSession(), { preferences } = workspace;
  const label = $derived(viewLabels[name]);
  const settings = $derived(name === 'state' ? session.stateTable : preferences.modelTable);
  const selected = $derived(workspace.lookup(workspace.selected) ?? null);
  // The tables show only while a case is open.
  const opened = session.case;
  let table = $state<VirtualTable>();
  const document = $derived(opened.document);
  export function classes() { return opened.summary.classes; }
  const target = $derived(workspace.tableTarget), query = $derived(workspace.query);
  const key = $derived(target ? targetKey(target) : '');
  const group = $derived(opened.summary.classes.find(item => item.key === key));
  const available = $derived(columnsOf(!!group?.named, target, session.columns[name]));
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
  const calculation = (column: ElementColumn) => derivedOutput(outputMeasure(column.field?.id ?? column.key).output);
  const visible = $derived([...available.filter(column => column.key === 'class'), ...ordered.filter(column => column.visible)]
    .map(column => calculation(column) ? { ...column, menu: true } : column));
  // Each sample of a run is installed for the state table to read. The table reads its window again where it is: its source
  // is the same, so it does not go looking for the selected row.
  let revision = $state(0);
  $effect.pre(() => {
    if (name !== 'state') return;
    void opened.frame(session.simulation.run?.values ?? null).catch(() => {});
    untrack(() => { revision++; });
  });
  const source = $derived(opened.table({ name, target, keys: visible.map(column => column.key), state: session.inspected?.id ?? null }));
  function lookup(id: string) {
    const row = document.get(id);
    return row && entryOf(document, row);
  }
  const caption = $derived(group?.display ?? 'All classes');
  const sort = $derived<TableSort | null>(savedSort && (savedSort.key === 'id' || visible.some(column => column.key === savedSort.key))
    ? { column: savedSort.key === 'id' ? null : visible.findIndex(column => column.key === savedSort.key), dir: savedSort.dir } : null);

  let rows = $state.raw<readonly string[]>([]);
  function windowChanged(ids: readonly string[]) {
    untrack(() => {
      if (rows.length !== ids.length || ids.some((id, i) => id !== rows[i])) rows = ids;
    });
  }
  const fullSort = $derived(sort?.column != null && !!sampledName(visible[sort.column]?.key ?? ''));
  $effect(() => {
    const run = session.simulation.run, shown = name === 'state' ? target : null, ids = fullSort ? null : rows;
    const fields = visible.flatMap(column => pinnedName(column.key) ?? []);
    untrack(() => run?.showValues(shown, ids, fields));
  });
  onDestroy(() => session.simulation.run?.showValues(null));
  let menu = $state.raw<{ label: string; output: Derived; at: { x: number; y: number } } | null>(null);
  function columnMenu(key: string, at: { x: number; y: number }) {
    const column = visible.find(item => item.key === key), output = column && calculation(column);
    if (output) menu = { at, output, label: column.label + ' column options' };
  }
  export function controls() { return { columns: ordered, show, move, reset: () => settings.set(key, { columns: [], widths: {} }) }; }
  export function focus() { table?.focus(); }
  focusable('table', focus);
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
  <VirtualTable id="case-elements" bind:this={table} {source} {revision} columns={visible} identity={{ label: 'ID', width: 96 }} label={caption} {query}
    resetKey={name + key}
    bind:widths={() => saved.widths, widths => settings.set(key, { widths })}
    emptyText={query.trim() ? 'No matching elements.' : 'No elements in this class.'}
    {onresults} onwindow={name === 'state' ? windowChanged : undefined} oncolumnmenu={columnMenu}
    onopen={id => { const entry = lookup(id); if (entry) workspace.openElement(entry); }}
    onmenu={(id, at) => { const entry = lookup(id); if (entry) workspace.openMenu(entry, at, name); }}
    bind:sort={() => sort, next => settings.set(key, {
      sort: next ? { key: next.column === null ? 'id' : visible[next.column]!.key, dir: next.dir } : null,
    })}
    bind:selected={() => selected?.id ?? null, id => workspace.choose((id === null ? undefined : lookup(id)) ?? null)} />
  {#if menu}
    {@const shown = menu}
    {#key shown}<ColumnMenu {document} {...shown} onclose={() => { if (menu === shown) menu = null; }} />{/key}
  {/if}
</section>

<style>
  .element-table { display: flex; flex: 1; min-height: 0; }
</style>
