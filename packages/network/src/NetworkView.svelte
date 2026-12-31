<script lang="ts">
  import { dataset, elementLabel, labelOf, refOf, rowsOf, sameReference } from 'case';
  import type { ElementRef } from 'formats';
  import type { Row, Rows, View } from 'latkit';
  import { menuTarget } from 'renderer';
  import { switchingName, type Clock, type Simulation } from 'run';
  import { getAbortSignal, onDestroy, onMount, untrack } from 'svelte';
  import { getNotices, reload, type Command } from 'ui';
  import LoadingBar from 'ui/LoadingBar.svelte';
  import { undocked, type Dock } from './dock.js';
  import { geography, loadGeography, type Geography } from './geography.js';
  import { NetworkHost } from './host.svelte.js';
  import { marks } from './marks.js';
  import type { Network } from './network.svelte.js';

  let { network, simulation, still = false, dock = undocked, selected, hovered, onhover, onselect, onopen, onmenu, onexport, onread }: {
    /** How the open case is drawn. A view is of one case. */
    network: Network;
    /** The runs whose results it draws: the network reads each one shown, and draws the last it has caught up with. */
    simulation: Pick<Simulation, 'run' | 'drawn'>;
    /** Whether a picture is being made, which borrows the view: it keeps the map it has. */
    still?: boolean;
    dock?: Dock;
    selected: ElementRef | null; hovered: ElementRef | null;
    onhover: (ref: ElementRef | null) => void;
    onselect: (ref: ElementRef | null) => void;
    onopen: (ref: ElementRef) => void;
    /** Asks for the menu of an element, or of the network where there is none, with the network's own commands. */
    onmenu: (ref: ElementRef | null, at: { readonly x: number; readonly y: number }, commands: readonly Command[]) => void;
    onexport: () => void;
    /** Asks for the state to be read: once the case has drawn, or as soon as a mapping reads it. */
    onread: () => void;
  } = $props();
  const notices = getNotices(), inspectionId = $props.id();
  // A view keeps the case it opened with.
  const { opened } = untrack(() => network);
  const { document } = $derived(opened);
  let canvas: HTMLCanvasElement;
  const run = $derived(simulation.drawn);
  $effect(() => { simulation.run?.network.want(network.sampled); });
  $effect(() => {
    const reader = simulation.run?.network;
    if (!reader) return;
    reader.shown = true;
    return () => { reader.shown = false; };
  });

  // A map read since the page opened is in the first frame. One still loading joins the view as it lands.
  let archive = $state.raw<Geography>();
  $effect(() => {
    const url = network.map?.url;
    if (!url || still) return;
    archive = geography(url);
    if (archive) return;
    const signal = getAbortSignal();
    void loadGeography(url).then(map => { if (!signal.aborted) archive = map; });
  });
  const sources = $derived(run?.recording.sources ?? []);
  const drawing = $derived(network.draw({
    recorded: run ? run.network.outputs : null, switching: sources.some(({ name }) => name === switchingName), geography: archive,
  }));
  const empty = $derived(!document.count(marks.buses.target));

  const host = new NetworkHost({ opened, drawing: () => drawing, sources: () => sources, dock: () => dock });
  onDestroy(() => { onhover(null); host.destroy(); });
  onMount(() => { void host.show(canvas); });
  /** The view while it can draw. */
  const view = $derived(host.stopped ? undefined : host.view);
  $effect(() => {
    if (!view) return;
    void drawing; void sources;
    untrack(() => { void host.update(); });
  });
  $effect(() => {
    if (!view) return;
    void dock;
    untrack(() => host.layout());
  });
  $effect(() => { if (view && run) return run.clock.attach(view); });

  const { ready, fault } = $derived(host), exportable = $derived(!fault && !empty);
  // Only a new page draws again after latkit stops. Anything else is worth another try in this one.
  notices.watch(() => fault ? 'Rendering is unavailable. ' + fault : '',
    () => ({ action: host.stopped ? reload : { label: 'Try rendering again', run: () => host.retry(canvas) } }));
  notices.watch(() => host.issues);
  $effect(() => { if (ready || fault || network.usesState) onread(); });

  /** The element of the case a row stands for. A map's rows stand for none. */
  const elementOf = (row: Row | undefined) => row?.data === dataset ? document.get(refOf(row)) : undefined;
  const only = ([rows]: readonly Rows[]): Row | undefined => rows && { data: rows.data, table: rows.table, id: rows.ids[0]! };
  /** What was last picked on the canvas, which is there to see. */
  let picked: ElementRef | null = null;
  function listen(view: View) {
    view.on('hovered', ({ hit, trigger }) => {
      const element = elementOf(hit?.row);
      onhover(element?.ref ?? null);
      // The description is read when focus arrives. Each step is said as it is taken.
      if (trigger.device === 'keyboard') notices.step(element ? elementLabel(element) : '');
    });
    view.on('selection', ({ rows, trigger }) => {
      if (!trigger) return;
      onselect(picked = elementOf(only(rows.filter(({ data, ids }) => data === dataset && ids.length)))?.ref ?? null);
    });
    view.on('open', ({ hit }) => { const element = elementOf(hit.row); if (element) onopen(element.ref); });
    view.on('menu', event => {
      const [x, y] = event.trigger.point, box = canvas.getBoundingClientRect();
      picked = menuTarget(event, row => elementOf(row)?.ref, selected);
      focus();
      onmenu(picked, { x: box.left + x, y: box.top + y }, [
        { label: 'Fit view', icon: 'fit', disabled: !view || !ready || empty, run: () => { host.fit(); queueMicrotask(focus); } },
        { label: 'Export…', icon: 'export', disabled: !exportable, run: onexport },
      ]);
    });
  }
  $effect(() => { const opened = host.view; if (opened) untrack(() => listen(opened)); });
  $effect(() => { if (view) view.selection = rowsOf(document, selected); });
  $effect(() => { if (view) view.hovered = only(rowsOf(document, hovered)) ?? null; });
  // What is picked here stays where it is. What is selected elsewhere is brought into view.
  $effect(() => {
    if (!view || !selected || sameReference(picked, selected)) return;
    untrack(() => {
      const row = only(rowsOf(document, selected));
      if (row && drawing.tables.some(([, table]) => table === row.table)) void view.fit({ reveal: row }).catch(() => {});
    });
  });

  const inspection = $derived(Object.entries({ Selected: selected, Hovered: hovered }).flatMap(([verb, ref]) => {
    const element = ref && document.get(ref);
    if (!element) return [];
    const { class: kind, label, name } = labelOf(element), membership = element.ref.collection === 'buses' ? network.membership(element.ref.id) : '';
    return [`${verb}: ${kind} ${label}${name && ` (${name})`}${membership && `, ${membership}`}`];
  }).join('. '));
  const categories = $derived(drawing.categories.map(({ title, names }) => `${title}: ${names.join(', ')}`).join('. '));

  /** What a picture is made of: the view, how large it is, the tables that frame the case, and the time of the run it shows. */
  interface Shown {
    readonly view: View;
    readonly canvas: readonly [width: number, height: number];
    readonly tables: readonly [data: string, table: string][];
    readonly clock?: Clock;
  }
  let request = $state.raw<Shown>();
  // Taken once, when all that is asked for has drawn, what a run has yet to read for it included.
  $effect(() => {
    if (!still) { request = undefined; return; }
    if (request || !exportable || !host.view || !host.drawn) return;
    const latest = simulation.run;
    if (latest?.recorded && !latest.network.ready && !latest.error) return;
    request = { view: host.view, canvas: [canvas.clientWidth, canvas.clientHeight], tables: drawing.tables, ...run && { clock: run.clock } };
  });
  /** Whether a picture can be made, why not, and what it is made of once `still` and drawn. */
  export function picture() { return { exportable, fault, request }; }
  export function focus() { canvas.focus({ preventScroll: true }); }
</script>

<div class="network-view">
  <span class="sr-only" id={inspectionId}>{inspection} {categories}</span>
  <canvas bind:this={canvas} class:revealed={host.presented} aria-busy={!fault && !ready} aria-label="Network view"
    aria-describedby={inspectionId} data-ready={host.drawn} tabindex="0" onblur={() => notices.step('')}></canvas>
  {#if drawing.attribution}<small class="attribution">{drawing.attribution}</small>{/if}
  <LoadingBar busy={!fault && !empty && !ready} label="Loading network" />
  {#if empty}
    <div class="view-message empty-message"><p>No network elements.</p></div>
  {/if}
</div>

<style>
  .network-view, canvas { width: 100%; height: 100%; }
  .network-view { position: relative; container: canvas-view / inline-size; overflow: hidden; background: var(--color-bg); }
  canvas { display: block; opacity: 0; }
  canvas.revealed { opacity: 1; }
  :global(:root[data-motion="full"]) canvas { transition: opacity 240ms ease-out; }
  canvas:focus-visible { outline-offset: calc(-1 * var(--focus-width)); }
  .attribution { position: absolute; bottom: var(--spacing-xs); right: var(--spacing-xs); max-width: 65%; overflow-wrap: anywhere;
    background: var(--color-bg); padding: 2px 5px; font: var(--type-caption); pointer-events: none; }
  .empty-message { pointer-events: none; }
</style>
