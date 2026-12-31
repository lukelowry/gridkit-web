<script lang="ts">
  import { errorMessage } from './errors.js';
  import { columnWidth, displayCell, type TableColumn, type TableSort, type TableSource, type TableWindow } from './table.js';
  import { getNotices } from './notices.svelte.js';
  import { getAbortSignal, untrack } from 'svelte';
  import { createVirtualizer } from '@tanstack/svelte-virtual';
  import type { HTMLAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';
  import ResizeHandle from './ResizeHandle.svelte';


  let {
    source,
    identity,
    columns,
    widths = $bindable({}),
    label,
    query,
    sort = $bindable(null),
    selected = $bindable(null),
    emptyText = 'No rows match.',
    onresults,
    onwindow,
    resetKey = '',
    onopen,
    onmenu,
    oncolumnmenu,
    class: className,
    ...rest
  }: Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
    readonly source: TableSource;
    readonly identity: { readonly label: string; readonly width: number };
    readonly columns: readonly TableColumn[];
    widths?: Record<string, number>;
    readonly label: string;
    readonly query: string;
    sort?: TableSort | null;
    selected?: string | null;
    readonly emptyText?: string;
    onwindow?: ((ids: readonly string[]) => void) | undefined;
    onresults?: (total: number) => void;
    resetKey?: string;
    onopen?: (key: string) => void;
    /** Asks for the menu of column `key`, one whose `menu` is set; any other header keeps the browser's menu. */
    oncolumnmenu?: (key: string, at: { x: number; y: number }) => void;
    /** Asks for row `key`'s menu at a viewport point; without it, rows keep the browser's menu. */
    onmenu?: (key: string, at: { readonly x: number; readonly y: number }) => void;
  } = $props();

  // Firefox dispatches contextmenu before release. Open on release so the same gesture cannot dismiss the popover.
  const mouseContext = (event: MouseEvent) => event.button === 2 && (!(event instanceof PointerEvent) || event.pointerType === 'mouse');
  function columnMenu(event: MouseEvent | KeyboardEvent, { key, menu }: TableColumn) {
    if (!oncolumnmenu || !menu) return;
    const head = (event.currentTarget as HTMLElement).closest('[role="columnheader"]')!;
    if (event instanceof KeyboardEvent && event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    event.preventDefault(); event.stopPropagation();
    const opener = head.querySelector<HTMLButtonElement>('.vt__sort')!;
    (event.currentTarget instanceof HTMLButtonElement && event.currentTarget.classList.contains('vt__menu') ? event.currentTarget : opener).focus({ preventScroll: true });
    const box = opener.getBoundingClientRect();
    oncolumnmenu(key, event instanceof MouseEvent && event.button === 2
      ? { x: event.clientX, y: event.clientY } : { x: box.left, y: box.bottom });
  }
  const id = $props.id();
  let grid = $state<HTMLElement>();
  let probe = $state<HTMLElement>();
  let header = $state<HTMLElement>();
  let view = $state.raw<TableWindow & { readonly offset: number }>({ rows: [], total: 0, offset: 0 });
  let loading = $state(false);
  let failure = $state<string | null>(null);
  getNotices().watch(() => failure);
  let rowHeight = $state(32);
  let headerHeight = $state(36);
  const virtualizer = createVirtualizer<HTMLElement, HTMLElement>({
    count: 0, getScrollElement: () => null, estimateSize: () => 32, overscan: 6,
  });
  const items = $derived($virtualizer.getVirtualItems());
  const first = $derived(items[0]?.index ?? 0);
  const count = $derived(items.length || 1);
  const total = $derived(view.total);
  $effect(() => { onresults?.(total); });
  $effect(() => { onwindow?.(view.rows.map(row => row.key)); });

  let cursor = $state(0);
  const active = $derived(Math.min(cursor, view.total - 1));
  const heads: readonly TableColumn[] = $derived([{ key: 'id', ...identity }, ...columns]);
  let viewportWidth = $state(0), viewportHeight = $state(0);
  let preview = $state<{ key: string; width: number } | null>(null);
  // Leave room beside the pinned ID when the viewport narrows, retaining its saved width.
  const idMax = $derived(Math.max(columnWidth.min, Math.min(columnWidth.max, Math.floor(viewportWidth / 2))));
  const sizes = $derived(heads.map((head, index) => Math.min(index === 0 ? idMax : columnWidth.max,
    preview?.key === head.key ? preview.width : widths[head.key] ?? Math.max(head.width, fitted[head.key] ?? 0))));
  const template = $derived(`${sizes.map(size => `${size}px`).join(' ')} minmax(0, 1fr)`);
  const width = $derived(sizes.reduce((sum, size) => sum + size, 0));
  function resetWidth(key: string) {
    const { [key]: _, ...rest } = widths;
    widths = rest;
  }

  /** What each column takes to show its header and every row seen. It widens for a longer one, and never narrows as one is read. */
  let fitted = $state.raw<Readonly<Record<string, number>>>({});
  let fittedKey = '';
  const text = document.createElement('canvas').getContext('2d')!;
  const inset = (element: Element) => {
    const { paddingLeft, paddingRight } = getComputedStyle(element);
    return parseFloat(paddingLeft) + parseFloat(paddingRight);
  };
  function fit(rows: TableWindow['rows']) {
    const { fontSize, fontFamily } = getComputedStyle(grid!), cell = inset(probe!), seen = fittedKey === resetKey ? fitted : {};
    // The weight of an ID, the heaviest text here.
    text.font = `500 ${fontSize} ${fontFamily}`;
    const wide = (value: string, around: number) => Math.min(columnWidth.fit, Math.ceil(text.measureText(value).width + around) + 1);
    const next = Object.fromEntries(heads.map(({ key, label, precision }, index) => {
      const head = header!.children[index]!;
      // Beside its label a header keeps the room of the arrow that says it is sorted.
      let size = seen[key] ?? wide(label, inset(head) + inset(head.querySelector('.vt__sort')!) + 16);
      for (const row of rows) size = Math.max(size, wide(index === 0 ? row.label : displayCell(row.cells[index - 1]!, precision), cell));
      return [key, size];
    }));
    fittedKey = resetKey;
    if (heads.some(({ key }) => next[key] !== fitted[key])) fitted = { ...seen, ...next };
  }
  export function focus() { grid?.focus({ preventScroll: true }); }

  const rowId = (position: number): string => `${id}-row-${position}`;
  $effect(() => {
    if (!probe || !header || !grid) return;
    const row = probe, head = header, element = grid;
    const measure = () => {
      // CSS remains the authority for touch targets and text size, which may leave a row a fraction of a pixel.
      viewportWidth = element.clientWidth;
      viewportHeight = element.clientHeight;
      const rowSize = row.getBoundingClientRect().height, headSize = head.getBoundingClientRect().height;
      if (rowSize) rowHeight = rowSize;
      if (headSize) headerHeight = headSize;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(row);
    observer.observe(head);
    return () => observer.disconnect();
  });
  $effect(() => {
    const element = grid, size = rowHeight, padding = headerHeight, rows = total;
    untrack(() => {
      const resized = $virtualizer.options.estimateSize(0) !== size;
      $virtualizer.setOptions({
        count: rows, getScrollElement: () => element ?? null, estimateSize: () => size,
        paddingStart: padding, scrollPaddingStart: padding,
      });
      if (resized) $virtualizer.measure();
    });
  });
  $effect(() => {
    const signal = getAbortSignal();
    const offset = first;
    let answer: TableWindow | Promise<TableWindow>;
    try {
      answer = source.window(query, sort, offset, count, signal);
    } catch (error) {
      failure = errorMessage(error);
      loading = false;
      return;
    }
    if (!(answer instanceof Promise)) {
      const { rows } = answer;
      view = { ...answer, offset };
      untrack(() => fit(rows));
      failure = null;
      loading = false;
      return;
    }
    loading = true;
    answer.then(
      (rows) => {
        if (signal.aborted) return;
        view = { ...rows, offset };
        fit(rows.rows);
        failure = null;
        loading = false;
      },
      (error: unknown) => {
        if (signal.aborted) return;
        failure = errorMessage(error);
        loading = false;
      },
    );
  });
  let asked: { query: string; sort: TableSort | null; resetKey: string } | undefined;
  $effect(() => {
    const next = { query, sort, resetKey };
    const changed = asked !== undefined && (asked.query !== next.query || asked.sort !== next.sort || asked.resetKey !== next.resetKey);
    asked = next;
    if (!changed) return;
    untrack(() => {
      cursor = 0;
      $virtualizer.scrollToOffset(0);
    });
  });
  let navigation = 0;

  $effect(() => {
    const key = selected;
    const lookup = source, requested = navigation;
    const signal = getAbortSignal();
    if (key === null || !lookup.locate) return;
    void Promise.resolve(lookup.locate(key, query, sort, signal)).then(position => {
      if (signal.aborted || selected !== key || requested !== navigation) return;
      if (position !== null) untrack(() => activate(position));
    }, () => {});
  });

  function activate(position: number): void {
    if (view.total === 0) return;
    navigation++;
    cursor = Math.min(Math.max(position, 0), view.total - 1);
    $virtualizer.scrollToIndex(cursor, { align: 'auto' });
  }

  function selectActive(open: boolean): void {
    if (view.total === 0) return;
    const asked = source, askedQuery = query, askedSort = sort, requested = ++navigation;
    let answer: TableWindow | Promise<TableWindow>;
    try {
      answer = source.window(query, sort, active, 1);
    } catch (error) {
      failure = errorMessage(error);
      return;
    }
    Promise.resolve(answer).then(
      (rows) => {
        if (requested === navigation && rows.rows[0] && source === asked && query === askedQuery && sort === askedSort) {
          selected = rows.rows[0].key;
          if (open) onopen?.(selected);
        }
      },
      (error: unknown) => {
        if (source === asked) failure = errorMessage(error);
      },
    );
  }

  function rowAt(target: EventTarget | null): { readonly key: string; readonly position: number } | undefined {
    const row = target instanceof Element ? target.closest<HTMLElement>('[role="row"][data-key]') : null;
    if (!row) return undefined;
    return { key: row.dataset['key']!, position: Number(row.getAttribute('aria-rowindex')) - 2 };
  }

  function pressed(event: MouseEvent): void {
    const row = rowAt(event.target);
    if (!row) return;
    focus();
    navigation++;
    cursor = row.position;
    selected = row.key;
  }

  // A row's menu opens where it was pressed; the menu key opens the active row's below its name.
  function menu(event: MouseEvent): void {
    const row = rowAt(event.target);
    if (!row || !onmenu) return;
    event.preventDefault();
    focus();
    navigation++;
    cursor = row.position;
    onmenu(row.key, { x: event.clientX, y: event.clientY });
  }
  /** False while the active row is scrolled out of the window. */
  function menuForActive(): boolean {
    const row = grid?.querySelector<HTMLElement>(`[id="${rowId(active)}"]`), name = row?.querySelector('[data-part="identity"]')?.getBoundingClientRect();
    if (row && name) onmenu?.(row.dataset['key']!, { x: name.left + 12, y: name.bottom });
    return !!name;
  }
  // A menu asked for a row scrolled away waits for the window that brings the row back.
  let menuPending = false;
  $effect(() => {
    void view;
    if (!menuPending) return;
    menuPending = false;
    untrack(menuForActive);
  });

  function keydown(event: KeyboardEvent): void {
    if (event.target !== event.currentTarget) return;
    if (onmenu && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      event.preventDefault();
      if (!menuForActive() && view.total) { menuPending = true; activate(active); }
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectActive(event.key === 'Enter');
      return;
    }
    const page = Math.max(1, Math.floor(((grid?.clientHeight ?? 0) - headerHeight) / rowHeight));
    const targets: Record<string, number> = {
      ArrowDown: active + 1, ArrowUp: active - 1,
      PageDown: active + page, PageUp: active - page,
      Home: 0, End: view.total - 1,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    activate(target);
  }

  function sortBy(column: number | null): void {
    if (sort?.column !== column) sort = { column, dir: 'asc' };
    else sort = sort.dir === 'asc' ? { column, dir: 'desc' } : null;
  }

  function ariaSort(column: number | null): 'ascending' | 'descending' | 'none' {
    if (sort?.column !== column) return 'none';
    return sort.dir === 'asc' ? 'ascending' : 'descending';
  }
</script>

<div class="vt-shell">
  <div
    {...rest}
    class={['vt', className]}
    role="grid"
    tabindex="0"
    aria-label={label}
    aria-rowcount={view.total + 1}
    aria-colcount={heads.length}
    aria-busy={loading}
    aria-activedescendant={active >= view.offset && active < view.offset + view.rows.length ? rowId(active) : undefined}
    style:--vt-cols={template}
    style:--vt-guide-height={`${viewportHeight}px`}
    bind:this={grid}
    onkeydown={keydown}
  >
    <div class="vt__measure vt__cell" aria-hidden="true" bind:this={probe}></div>
    <div id={`${id}-surface`} class="vt__surface" data-part="surface" style:height={`${$virtualizer.getTotalSize()}px`} style:inline-size={`${width}px`}>
      <div class="vt__header" role="row" bind:this={header}>
        {#each heads as head, index (resetKey + '/' + head.key)}
          {@const column = index === 0 ? null : index - 1}
          {@const name = head.group ? `${head.group} ${head.label}` : head.label}
          <div class="vt__head" class:vt__numeric={head.numeric} role="columnheader" tabindex="-1" onpointerup={event => { if (event.button === 2 && event.pointerType === 'mouse') columnMenu(event, head); }}
              oncontextmenu={event => {
                if (mouseContext(event)) { if (oncolumnmenu && head.menu) event.preventDefault(); }
                else columnMenu(event, head);
              }} aria-sort={ariaSort(column)}
            aria-label={head.group ? `${head.group} ${head.label}` : undefined} title={head.group ? `${head.group}: ${head.label}` : undefined} data-column={head.key}>
              <button type="button" class="vt__sort" onkeydown={event => columnMenu(event, head)} aria-label={`Sort by ${name}`} onclick={() => sortBy(column)}>
                <span class="vt__head-label">{head.label}</span>
                {#if sort !== null && sort.column === column}
                  <Icon name={sort.dir === 'asc' ? 'up' : 'chevron'} />
                {/if}
              </button>
              {#if oncolumnmenu && head.menu}
                <button type="button" class="vt__menu c-icon-btn" aria-label={name + ' column options'} aria-haspopup="menu"
                  onclick={event => columnMenu(event, head)}><Icon name="more" /></button>
              {/if}
              {#if index !== 0 || viewportWidth > 0}
                <ResizeHandle edge="right" inline value={sizes[index]!} min={columnWidth.min} max={index === 0 ? idMax : columnWidth.max}
                  controls={`${id}-surface`} label={`Resize ${name} column`}
                  onpreview={width => { preview = width === null ? null : { key: head.key, width }; }}
                  oncommit={width => { widths = { ...widths, [head.key]: width }; }} onreset={() => resetWidth(head.key)} />
              {/if}
          </div>
        {/each}
      </div>

      <!-- Rows step by the height as measured, as the virtualizer counts them: layout keeps a fraction only to 1/64px, which down a
           long table would part the rows from where it scrolls. -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <div class="vt__body" role="rowgroup" style:--vt-step={`${rowHeight}px`} onclick={pressed} onpointerup={event => { if (event.button === 2 && event.pointerType === 'mouse') menu(event); }}
        oncontextmenu={event => {
          if (mouseContext(event)) { if (onmenu && rowAt(event.target)) event.preventDefault(); }
          else menu(event);
        }} ondblclick={event => {
        const row = rowAt(event.target);
        if (row) onopen?.(row.key);
      }}>
        {#each view.rows as row, offset (row.key)}
          {@const position = view.offset + offset}
          <div
            id={rowId(position)}
            class={['vt__row', row.key === selected && 'vt__row--selected', position === active && 'vt__row--active']}
            role="row"
            aria-rowindex={position + 2}
            aria-selected={row.key === selected}
            data-key={row.key}
            style:--at={position}
          >
            <div class="vt__cell" role="gridcell" data-part="identity">
              <span class="vt__identity" title={row.label}>{row.label}</span>
            </div>
            {#each row.cells as cell, at (at)}
              <div class="vt__cell" class:vt__numeric={columns[at]?.numeric} role="gridcell" title={cell}><span>{displayCell(cell, columns[at]?.precision)}</span></div>
            {/each}
          </div>
        {/each}
      </div>
    </div>
    {#if failure === null && view.total === 0}
      <p class="vt__empty" role="status" data-part="empty">{emptyText}</p>
    {/if}
  </div>
</div>

<style>
  .vt-shell { position: relative; display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0; height: 100%; container-type: inline-size; --vt-head-h: max(36px, calc(1lh + 17px)); }
  /* Rows and the header grow with the text: a line, room either side, and the border. */
  .vt { --vt-row-h: max(32px, calc(1lh + 13px)); position: relative; flex: 1; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; background: var(--color-surface-1); color: var(--color-text-1); font: var(--type-compact); }
  .vt__measure { position: absolute; height: var(--vt-row-h); visibility: hidden; pointer-events: none; }
  .vt__empty { position: sticky; left: 0; width: 100%; margin: 0; padding: calc(2 * var(--spacing-lg)) var(--spacing-lg); color: var(--color-text-3); text-align: center; }
  .vt__surface { position: relative; min-width: 100%; }
  .vt__menu { display: none; position: absolute; inset-inline-end: var(--spacing-xs); }
  @media (pointer: coarse) {
    .vt__menu { display: inline-flex; }
    .vt__head:has(.vt__menu) .vt__sort { padding-inline-end: var(--control-height); }
  }
  .vt__header { position: sticky; top: 0; z-index: 1; display: grid; grid-template-columns: var(--vt-cols); height: var(--vt-head-h); border-bottom: 1px solid var(--color-border); background: var(--color-surface-2); }
  .vt__head { position: relative; display: flex; flex-direction: column; justify-content: center; min-width: 0; padding: var(--spacing-xs) var(--spacing-md); }
  .vt__head:has(:global(.resize-input)) .vt__sort { visibility: hidden; }
  .vt__head:last-child { --resize-overhang: 0px; }
  .vt__sort { display: flex; align-items: center; gap: var(--spacing-xs); min-width: 0; min-height: 28px; padding: 0; border: 0; border-radius: var(--radius-sm); color: var(--color-text-2); text-align: left; }
  .vt__sort :global(svg) { flex: none; width: 12px; height: 12px; color: var(--color-primary-text); }
  .vt__head-label, .vt__cell > span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .vt__body { position: absolute; inset: var(--vt-head-h) 0 0; }
  .vt__row { position: absolute; inset-inline: 0; display: grid; grid-template-columns: var(--vt-cols); align-items: stretch; height: var(--vt-row-h); border-bottom: 1px solid var(--color-divider); transform: translateY(calc(var(--at) * var(--vt-step))); cursor: pointer; contain: size style; background: var(--color-surface-1); }
  .vt__row:hover { background: var(--color-row-hover); }
  .vt__row--selected { background: var(--color-selected); }
  .vt:focus-visible .vt__row--active { outline: var(--focus-ring); outline-offset: calc(-1 * var(--focus-width)); }
  .vt__cell { display: flex; align-items: center; min-width: 0; padding-inline: var(--spacing-md); overflow: hidden; font-variant-numeric: tabular-nums; }
  .vt__numeric { text-align: right; }
  .vt__numeric.vt__cell, .vt__numeric .vt__sort { justify-content: flex-end; }
  /* Row identity remains visible when inspecting fields beyond the viewport. */
  .vt__head:first-child, .vt__cell[data-part="identity"] { position: sticky; left: 0; z-index: 1; background: inherit; border-right: 1px solid var(--color-divider); }
  /* Over the resize marks of the columns that scroll under it. */
  .vt__head:first-child { z-index: 5; background: var(--color-surface-2); }
  .vt__identity { width: 100%; color: var(--color-primary-text); font-weight: 500; }
  @media (max-width: 767px), (any-pointer: coarse) {
    .vt-shell { --vt-head-h: max(52px, calc(1lh + 17px)); }
    .vt { --vt-row-h: max(var(--spacing-touch-h), calc(1lh + 13px)); }
    .vt__sort { min-height: 44px; }
    .vt__head { padding-inline: var(--spacing-xs) var(--spacing-xl); }
  }
  @media (forced-colors: active) { .vt__row--selected { outline: 1px solid Highlight; background: Highlight; color: HighlightText; } .vt__row--selected .vt__identity { color: HighlightText; } }
</style>
