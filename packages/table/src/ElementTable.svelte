<script lang="ts">
  import { signalName, type Views } from 'case';
  import type { CaseDocument, ElementRef } from 'formats';
  import { derivedOutput, type Derived } from 'solver';
  import { columnWidth } from 'ui';
  import VirtualTable from 'ui/VirtualTable.svelte';
  import ColumnMenu from './ColumnMenu.svelte';
  import type { Tables } from './tables.svelte.js';

  interface Point { readonly x: number; readonly y: number }
  let { document, tables, views, onopen, onmenu, onresults }: {
    document: CaseDocument; tables: Tables; views: Views;
    onopen: (ref: ElementRef) => void;
    /** Asks for an element's menu at a point of the viewport. */
    onmenu: (ref: ElementRef, at: Point) => void;
    /** Says how many elements the search left. */
    onresults: (total: number) => void;
  } = $props();
  let grid = $state<VirtualTable>();
  let menu = $state.raw<{ output: Derived; at: Point } | null>(null);
  export function focus() { grid?.focus(); }
  const ref = (id: string) => document.get(id)!.ref;
</script>

<div class="element-table">
  <VirtualTable id="case-elements" bind:this={grid} source={tables.source} columns={tables.visible} identity={{ label: 'ID', width: columnWidth.min }}
    label={tables.label} query={views.query} resetKey={views.table + views.tableClass}
    bind:widths={tables.widths} bind:sort={tables.sort}
    bind:selected={() => views.selected?.id ?? null, id => views.select(id === null ? null : ref(id))}
    emptyText={views.query.trim() ? 'No matching elements.' : 'No elements in this class.'}
    {onresults} onwindow={tables.list} onopen={id => onopen(ref(id))} onmenu={(id, at) => onmenu(ref(id), at)}
    oncolumnmenu={(key, at) => { menu = { output: derivedOutput(signalName(key))!, at }; }} />
  {#if menu}
    {@const shown = menu}
    {#key shown}<ColumnMenu {...shown} baseHz={document.details.baseHz} onclose={() => { if (menu === shown) menu = null; }} />{/key}
  {/if}
</div>

<style>
  .element-table { display: flex; flex: 1; min-height: 0; }
</style>
