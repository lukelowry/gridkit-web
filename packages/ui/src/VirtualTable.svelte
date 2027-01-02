<script lang="ts">
  import { errorMessage } from './errors.js';
  import { rove } from './focus.js';
  import { columnWidth, displayCell, type TableColumn, type TableRows, type TableSort } from './table.js';
  import { getNotices } from './notices.svelte.js';
  import { getAbortSignal, tick, untrack } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';
  import IconButton from './IconButton.svelte';
  import ResizeHandle from './ResizeHandle.svelte';

  let {
    rows,
    identity,
    columns,
    widths = $bindable({}),
    label,
    query,
    sort = $bindable(null),
    selected = $bindable(null),
    emptyText = 'No matching rows',
    onresults,
    onwindow,
    resetKey = '',
    onopen,
    onmenu,
    oncolumnmenu,
    class: className,
    ...rest
  }: Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
    readonly rows: TableRows;
    readonly identity: { readonly label: string; readonly width: number };
    readonly columns: readonly TableColumn[];
    widths?: Record<string, number>;
    readonly label: string;
    readonly query: string;
    sort?: TableSort | null;
    selected?: string | null;
    readonly emptyText?: string;
    /** Says which rows are drawn: those on screen, and a screen of them either way. */
    onwindow?: ((ids: readonly string[]) => void) | undefined;
    onresults?: (total: number) => void;
    /** Names what is listed. Another starts from its first row and column. */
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
  let grid = $state<HTMLElement>(), header = $state<HTMLElement>();
  let cellProbe = $state<HTMLElement>(), headProbe = $state<HTMLElement>();
  let failure = $state<string | null>(null);
  getNotices().watch(() => failure);

  /** What was asked for, and the order it came in. */
  interface Asked { readonly rows: TableRows; readonly resetKey: string; readonly query: string; readonly key: string | undefined; readonly dir: TableSort['dir'] | undefined }
  let view = $state.raw<Asked & { readonly order: Uint32Array } | null>(null);
  let pending = $state(false);
  // Until other rows have their order, the rows on screen stay under their own heads.
  let last: { readonly columns: readonly TableColumn[]; readonly widths: Record<string, number>; readonly sort: TableSort | null; readonly label: string };
  const frame = $derived.by(() => !view || view.rows === rows ? last = { columns, widths, sort, label } : last);
  const shown = $derived(frame.columns);
  const keys = $derived(shown.map(({ key }) => key));
  const source = $derived(view?.rows ?? rows);
  const sortKey = $derived(sort?.key), sortDir = $derived(sort?.dir);
  $effect(() => {
    const signal = getAbortSignal(), asked = { rows, resetKey, query, key: sortKey, dir: sortDir };
    const by = sortKey === undefined ? null : { key: sortKey, dir: sortDir! };
    const failed = (cause: unknown) => {
      pending = false;
      if ((cause as Error).name !== 'AbortError') failure = errorMessage(cause);
    };
    try {
      // Rows to be sorted by what is still being read stay as they are, or come unsorted where there are none yet.
      const answer = rows.order(query, by, signal) ?? (untrack(() => view) ? null : rows.order(query, null, signal));
      pending = answer instanceof Promise;
      if (answer instanceof Promise) answer.then(order => { if (!signal.aborted) show(asked, order); }, cause => { if (!signal.aborted) failed(cause); });
      else if (answer) untrack(() => show(asked, answer));
    } catch (cause) { failed(cause); }
  });
  function show(asked: Asked, order: Uint32Array) {
    const other = view?.resetKey !== asked.resetKey;
    const anew = other || view!.query !== asked.query || view!.key !== asked.key || view!.dir !== asked.dir;
    view = { ...asked, order };
    pending = false;
    failure = null;
    cursor = positionOf(selected) ?? (anew ? 0 : cursor);
    if (!anew) return;
    revealed = null;
    scrollTo(0);
    if (other) void tick().then(() => { if (grid) grid.scrollLeft = 0; });
  }
  const order = $derived(view?.order);
  const total = $derived(order?.length ?? 0);
  $effect(() => { if (order) onresults?.(total); });
  /** Where the row `key` is among those listed. */
  function positionOf(key: string | null) {
    const place = key === null ? undefined : view?.rows.place(key), position = place === undefined ? -1 : view!.order.indexOf(place);
    return position < 0 ? undefined : position;
  }

  let rowHeight = $state(32), headerHeight = $state(36);
  let viewportWidth = $state(0), viewportHeight = $state(0), visible = $state(false);
  /** The font of the cells, and the room a cell, a head and a head with a menu keep around their text. */
  let type = $state.raw({ font: '', cell: 0, head: 0, menu: 0 });
  $effect(() => {
    if (!cellProbe || !headProbe || !header || !grid) return;
    const cell = cellProbe, headed = headProbe, head = header, element = grid;
    const inset = (element: Element) => {
      const { paddingLeft, paddingRight } = getComputedStyle(element);
      return parseFloat(paddingLeft) + parseFloat(paddingRight);
    };
    let live = true;
    const measure = () => {
      const showing = element.clientHeight > 0;
      // A scroller out of the layout forgets where it was.
      if (showing && !visible) element.scrollTop = top;
      visible = showing;
      if (!showing) return;
      // CSS remains the authority for touch targets and text size, which may leave a row a fraction of a pixel.
      viewportWidth = element.clientWidth;
      viewportHeight = element.clientHeight;
      rowHeight = cell.getBoundingClientRect().height;
      headerHeight = head.getBoundingClientRect().height;
      const { fontSize, fontFamily } = getComputedStyle(element);
      // The weight of an ID, the heaviest text here.
      const next = { font: `500 ${fontSize} ${fontFamily}`, cell: inset(cell), head: inset(headed), menu: inset(headed.firstElementChild!) };
      if (next.font === type.font && next.cell === type.cell && next.head === type.head && next.menu === type.menu) return;
      type = next;
      // Text measured before its font has loaded is measured again.
      if (!document.fonts.check(next.font)) void document.fonts.load(next.font).then(() => { if (live && type === next) type = { ...next }; }, () => {});
    };
    untrack(measure);
    const observer = new ResizeObserver(measure);
    for (const target of [element, cell, head]) observer.observe(target);
    return () => { live = false; observer.disconnect(); };
  });

  /** How far down it is scrolled. */
  let top = $state(0);
  /** Whether columns are scrolled under the ID. */
  let under = $state(false);
  /** Scrolls there with the rows there already drawn. */
  function scrollTo(next: number) {
    top = Math.max(0, Math.min(next, headerHeight + total * rowHeight - viewportHeight));
    void tick().then(() => { if (grid) grid.scrollTop = top; });
  }
  // A screen of rows is kept drawn either way, a few at a time, so a scroll finds them there.
  const step = 8;
  const screen = $derived(Math.ceil(viewportHeight / rowHeight) + 1);
  const size = $derived(Math.min(total, 3 * screen + step));
  const first = $derived(Math.max(0, Math.min(total - size, Math.floor((top / rowHeight - screen) / step) * step)));
  const drawn = $derived(Array.from({ length: size }, (_, at) => first + at));
  $effect(() => { if (view) { const { rows, order } = view; onwindow?.(drawn.map(position => rows.row(order[position]!, []).key)); } });

  let cursor = $state(0);
  const active = $derived(Math.min(cursor, total - 1));
  const heads: readonly TableColumn[] = $derived([{ key: 'id', ...identity }, ...shown]);
  /** The head Tab goes to: the last one used. The arrow keys move among the others. */
  let current = $state('id');
  const reached = $derived(heads.some(({ key }) => key === current) ? current : 'id');
  function moveHead(event: KeyboardEvent) {
    if (!(event.target as Element).matches('.vt__sort')) return;
    const next = rove(event.key, heads.findIndex(({ key }) => key === reached), heads.length, ['ArrowLeft', 'ArrowRight']);
    if (next === undefined) return;
    event.preventDefault();
    header!.querySelectorAll<HTMLElement>('.vt__sort')[next]!.focus();
  }
  let preview = $state<{ key: string; width: number } | null>(null);
  // Leave room beside the pinned ID when the viewport narrows, retaining its saved width.
  const idMax = $derived(Math.max(columnWidth.min, Math.min(columnWidth.max, Math.floor(viewportWidth / 2))));

  const canvas = document.createElement('canvas').getContext('2d')!;
  let fits = { rows: undefined as TableRows | undefined, type: undefined as typeof type | undefined, widths: new Map<string, number>(), letters: new Map<string, number>() };
  /** What each column takes to show its head and what the class holds of it. Scrolling never moves it. */
  function fit(column: TableColumn) {
    if (fits.type !== type) fits = { rows: undefined, type, widths: new Map(), letters: new Map() };
    if (fits.rows !== source) fits = { ...fits, rows: source, widths: new Map() };
    const { widths, letters } = fits, known = widths.get(column.key);
    if (known !== undefined) return known;
    canvas.font = type.font;
    // Names come by the ten thousand, so text is measured a letter at a time. Cells give every digit the room of a 0.
    const wide = (text: string) => {
      let sum = 0;
      for (const letter of text) {
        let width = letters.get(letter);
        if (width === undefined) letters.set(letter, width = canvas.measureText(letter >= '0' && letter <= '9' ? '0' : letter).width);
        sum += width;
      }
      return sum;
    };
    // Beside its label a head keeps the room of the arrow that says it is sorted.
    let width = wide(column.label) + type.head + (column.menu ? type.menu : 0) + 16;
    for (const text of source.texts(column.key)) if ((width = Math.max(width, wide(displayCell(text, column)) + type.cell)) >= columnWidth.fit) break;
    width = Math.max(column.width, Math.min(columnWidth.fit, Math.ceil(width) + 1));
    widths.set(column.key, width);
    return width;
  }
  const fitted = $derived(type.font ? heads.map(fit) : heads.map(({ width }) => width));
  const sizes = $derived(heads.map(({ key }, index) => Math.min(index === 0 ? idMax : columnWidth.max,
    preview?.key === key ? preview.width : frame.widths[key] ?? fitted[index]!)));
  const template = $derived(`${sizes.map(size => `${size}px`).join(' ')} minmax(0, 1fr)`);
  const width = $derived(sizes.reduce((sum, size) => sum + size, 0));
  function resetWidth(key: string) {
    const { [key]: _, ...rest } = widths;
    widths = rest;
  }

  export function focus() { grid?.focus({ preventScroll: true }); }
  const rowId = (position: number): string => `${id}-row-${position}`;

  // An element selected here or elsewhere is brought into view once, and from there scrolling is its user's.
  let revealed: string | null = null;
  $effect(() => {
    const key = selected;
    if (!visible || !view) return;
    if (key === null) { revealed = null; return; }
    untrack(() => {
      const position = key === revealed ? undefined : positionOf(key);
      if (position === undefined) return;
      revealed = key;
      activate(position);
    });
  });

  function activate(position: number): void {
    if (!total) return;
    cursor = Math.min(Math.max(position, 0), total - 1);
    const start = cursor * rowHeight, end = start + rowHeight + headerHeight - viewportHeight;
    if (start < top) scrollTo(start); else if (end > top) scrollTo(end);
  }
  function selectActive(open: boolean): void {
    if (!view || !total) return;
    selected = view.rows.row(view.order[active]!, []).key;
    if (open) onopen?.(selected);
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
    cursor = row.position;
    selected = row.key;
  }

  // A row's menu opens where it was pressed; the menu key opens the active row's below its name.
  function menu(event: MouseEvent): void {
    const row = rowAt(event.target);
    if (!row || !onmenu) return;
    event.preventDefault();
    focus();
    cursor = row.position;
    onmenu(row.key, { x: event.clientX, y: event.clientY });
  }
  async function menuForActive() {
    activate(active);
    await tick();
    const row = document.getElementById(rowId(active)), name = row?.querySelector('[data-part="identity"]')?.getBoundingClientRect();
    if (row && name) onmenu?.(row.dataset['key']!, { x: name.left + 12, y: name.bottom });
  }

  function keydown(event: KeyboardEvent): void {
    if (event.target !== event.currentTarget) return;
    if (onmenu && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      event.preventDefault();
      void menuForActive();
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectActive(event.key === 'Enter');
      return;
    }
    const page = Math.max(1, Math.floor((viewportHeight - headerHeight) / rowHeight));
    const targets: Record<string, number> = {
      ArrowDown: active + 1, ArrowUp: active - 1,
      PageDown: active + page, PageUp: active - page,
      Home: 0, End: total - 1,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    activate(target);
  }

  function sortBy(key: string): void {
    if (sort?.key !== key) sort = { key, dir: 'asc' };
    else sort = sort.dir === 'asc' ? { key, dir: 'desc' } : null;
  }

  function ariaSort(key: string): 'ascending' | 'descending' | 'none' {
    if (frame.sort?.key !== key) return 'none';
    return frame.sort.dir === 'asc' ? 'ascending' : 'descending';
  }
</script>

<div class="vt-shell">
  <div
    {...rest}
    class={['vt', { under }, className]}
    role="grid"
    tabindex="0"
    aria-label={frame.label}
    aria-rowcount={total + 1}
    aria-colcount={heads.length}
    aria-busy={pending}
    aria-activedescendant={active >= first && active < first + size ? rowId(active) : undefined}
    style:--vt-cols={template}
    style:--vt-guide-height={`${viewportHeight}px`}
    style:scroll-padding-inline-start={`${sizes[0]}px`}
    bind:this={grid}
    onkeydown={keydown}
    onscroll={() => { if (visible) { top = Math.max(0, grid!.scrollTop); under = grid!.scrollLeft > 0; } }}
  >
    <div class="vt__measure vt__cell" aria-hidden="true" bind:this={cellProbe}></div>
    <div class="vt__measure vt__head" aria-hidden="true" bind:this={headProbe}><span class="vt__sort"></span><span class="vt__menu"></span></div>
    <div id={`${id}-surface`} class="vt__surface" data-part="surface" style:height={`${headerHeight + total * rowHeight}px`} style:inline-size={`${width}px`}>
      <!-- svelte-ignore a11y_interactive_supports_focus (Its heads take focus.) -->
      <div class="vt__header" role="row" bind:this={header} onkeydown={moveHead}>
        {#each heads as head, index (head.key)}
          {@const name = head.group ? `${head.group} ${head.label}` : head.label}
          {@const tabindex = head.key === reached ? 0 : -1}
          <div class="vt__head" class:vt__numeric={head.numeric} role="columnheader" tabindex="-1" onfocusin={() => { current = head.key; }} onpointerup={event => { if (event.button === 2 && event.pointerType === 'mouse') columnMenu(event, head); }}
              oncontextmenu={event => {
                if (mouseContext(event)) { if (oncolumnmenu && head.menu) event.preventDefault(); }
                else columnMenu(event, head);
              }} aria-sort={ariaSort(head.key)}
            aria-label={head.group ? `${head.group} ${head.label}` : undefined} title={head.group ? `${head.group}: ${head.label}` : undefined} data-column={head.key}>
              <button type="button" class="vt__sort" {tabindex} onkeydown={event => columnMenu(event, head)} aria-label={`Sort by ${name}`} onclick={() => sortBy(head.key)}>
                <span class="vt__head-label">{head.label}</span>
                {#if frame.sort?.key === head.key}
                  <Icon name={frame.sort.dir === 'asc' ? 'up' : 'chevron'} />
                {/if}
              </button>
              {#if oncolumnmenu && head.menu}
                <IconButton class="vt__menu" {tabindex} label={name + ' column options'} icon="more" aria-haspopup="menu" onclick={event => columnMenu(event, head)} />
              {/if}
              {#if index !== 0 || viewportWidth > 0}
                <ResizeHandle edge="right" inline {tabindex} value={sizes[index]!} min={columnWidth.min} max={index === 0 ? idMax : columnWidth.max}
                  controls={`${id}-surface`} label={`Resize ${name} column`}
                  onpreview={width => { preview = width === null ? null : { key: head.key, width }; }}
                  oncommit={width => { widths = { ...widths, [head.key]: width }; }} onreset={() => resetWidth(head.key)} />
              {/if}
          </div>
        {/each}
      </div>

      <!-- Rows step by the height as measured, as they are counted: layout keeps a fraction only to 1/64px, which down a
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
        <!-- A row scrolled out is drawn again as the one that comes in. -->
        {#each drawn as position (position % size)}
          {@const row = source.row(order![position]!, keys)}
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
              <div class="vt__cell" class:vt__numeric={shown[at]!.numeric} role="gridcell" title={cell}><span>{displayCell(cell, shown[at]!)}</span></div>
            {/each}
          </div>
        {/each}
      </div>
    </div>
    {#if view && !total}
      <p class="c-empty vt__empty" role="status" data-part="empty">{emptyText}</p>
    {/if}
  </div>
</div>

<style>
  .vt-shell { position: relative; display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0; height: 100%; container-type: inline-size; --vt-head-h: max(32px, calc(1lh + 13px)); }
  /* Rows and the header grow with the text: a line, and room either side. */
  .vt { --vt-row-h: max(28px, calc(1lh + 9px)); position: relative; flex: 1; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; background: var(--color-surface-1); color: var(--color-text-1); font: var(--type-compact); }
  .vt > .vt__measure { position: absolute; height: var(--vt-row-h); contain: strict; visibility: hidden; pointer-events: none; }
  .vt__empty { position: sticky; left: 0; width: 100%; padding: calc(2 * var(--spacing-lg)) var(--spacing-lg); text-align: center; }
  .vt__surface { position: relative; min-width: 100%; }
  .vt__head > :global(.vt__menu) { display: none; position: absolute; inset-inline-end: var(--spacing-xs); }
  .vt__header { --resize-mark: var(--color-outline); position: sticky; top: 0; z-index: 1; display: grid; grid-template-columns: var(--vt-cols); height: var(--vt-head-h); border-bottom: 1px solid var(--color-divider); background: var(--color-surface-1); }
  .vt__header:hover { --resize-mark: var(--color-border); }
  .vt__head { position: relative; display: flex; flex-direction: column; justify-content: center; min-width: 0; padding-inline: var(--spacing-md); }
  .vt__head:has(:global(.resize-input)) .vt__sort { visibility: hidden; }
  .vt__head:last-child { --resize-overhang: 0px; }
  .vt__sort { display: flex; align-items: center; gap: var(--spacing-xs); min-width: 0; min-height: 24px; padding: 0; border: 0; border-radius: var(--radius-sm); color: var(--color-text-3); text-align: left; }
  .vt__sort :global(svg) { flex: none; width: 12px; height: 12px; color: var(--color-primary-text); }
  .vt__head-label, .vt__cell > span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .vt__body { position: absolute; inset: var(--vt-head-h) 0 0; }
  .vt__row { position: absolute; inset-inline: 0; display: grid; grid-template-columns: var(--vt-cols); align-items: stretch; height: var(--vt-row-h); transform: translateY(calc(var(--at) * var(--vt-step))); cursor: pointer; contain: size style; background: var(--color-surface-1); }
  /* Opaque, as the ID is what the other cells scroll under. */
  .vt__row:hover { background: linear-gradient(var(--color-row-hover) 0 0) var(--color-surface-1); }
  .vt__row--selected { background: var(--color-selected); }
  /* Over the ID, which is over the other cells. */
  .vt:focus-visible .vt__row--active::after { content: ''; position: absolute; inset: 0; z-index: 2; outline: var(--focus-ring); outline-offset: calc(-1 * var(--focus-width)); pointer-events: none; }
  .vt__cell { display: flex; align-items: center; min-width: 0; padding-inline: var(--spacing-md); overflow: hidden; font-variant-numeric: tabular-nums; }
  .vt__numeric { text-align: right; }
  .vt__numeric.vt__cell, .vt__numeric .vt__sort { justify-content: flex-end; }
  /* Row identity remains visible when inspecting fields beyond the viewport. */
  .vt__head:first-child, .vt__cell[data-part="identity"] { position: sticky; left: 0; z-index: 1; background: inherit; border-right: 1px solid transparent; }
  .under :is(.vt__head:first-child, .vt__cell[data-part="identity"]) { border-right-color: var(--color-divider); }
  /* Over the resize marks of the columns that scroll under it. */
  .vt__head:first-child { z-index: 5; }
  .vt__identity { width: 100%; font-weight: 500; }
  @media (max-width: 767px), (any-pointer: coarse) {
    .vt-shell { --vt-head-h: max(52px, calc(1lh + 17px)); }
    .vt { --vt-row-h: max(var(--spacing-touch-h), calc(1lh + 13px)); }
    .vt__sort { min-height: 44px; }
    .vt__head > :global(.vt__menu) { display: inline-flex; }
    .vt__head:has(:global(.vt__menu)) .vt__sort { padding-inline-end: var(--control-height); }
  }
  /* Left to adjust the row, the browser backs its text with the page's color. */
  @media (forced-colors: active) {
    .vt__row--selected, .vt__row--selected:hover { background: Highlight; color: HighlightText; forced-color-adjust: none; }
    .vt:focus-visible .vt__row--selected::after { outline-color: HighlightText; outline-offset: calc(-2 * var(--focus-width)); }
  }
</style>
