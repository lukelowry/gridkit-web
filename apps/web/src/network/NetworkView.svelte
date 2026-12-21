<script lang="ts">
  import {
    dataset, earthSpace, entryOf, networkScene, refOf, rowsOf, sameReference, sceneTables, type Dock, type ExportRequest,
  } from 'workspace';
  import LoadingBar from '../ui/LoadingBar.svelte';
  import { getAbortSignal, onDestroy, untrack } from 'svelte';
  import type { Source, Tiles } from 'latkit';
  import { geography, geographyLayers, geographyOptions, loadGeography } from './geography.js';
  import type { ElementRef } from 'formats';
  import { getSession, getWorkspace } from '../context.js';
  import { focusable } from '../page.js';
  import { reload } from '../ui/errors.js';
  import type { CaseView } from './view.js';
  import { undocked, NetworkHost } from './network-host.svelte.js';

  let { active, dock = undocked }: { active: boolean; dock?: Dock } = $props();
  const workspace = getWorkspace(), session = getSession(), { notices, preferences } = workspace;
  const selected = $derived(workspace.selected), hovered = $derived(workspace.hovered);
  const onhover = (ref: ElementRef | null) => workspace.hover('network', ref);
  // The network shows only while a case is open.
  const opened = session.case;
  const run = $derived(session.simulation.drawn);

  // A stopped runtime draws again only in a new page; anything else is worth another try in this one.
  notices.watch(() => active && fault ? 'Rendering is unavailable. ' + fault : '',
    () => ({ action: host.stopped ? reload : { label: 'Try rendering again', run: () => host.retry(canvas) } }));
  notices.watch(() => issues.map(issue => issue.path + ': ' + issue.message).join('\n'));
  const tilt = 45;
  let canvas = $state<HTMLCanvasElement>();
  let projectionOverride = $state<boolean>();
  let pitch = $state(0);
  let picked: ElementRef | null | undefined;

  const plan = $derived(run ? session.runNetwork : session.caseNetwork);
  const revealed = $derived.by((): boolean => host.presented && host.ready);
  const style = $derived(geographyOptions(preferences.site, preferences.value.geography).style);
  const url = $derived(earthSpace(plan.space) ? style?.url : undefined);
  let archive = $state.raw<Tiles>();
  // Export borrows the live scene. Keep its background fixed until the dialog closes.
  const exporting = $derived(workspace.dialogs.showing('export'));
  $effect(() => {
    if (!active || !url || exporting) return;
    // Read since the page opened, the archive is in the view's first frame. One still loading joins the view when it lands.
    const held = geography(url);
    if (held) { archive = held; return; }
    const signal = getAbortSignal();
    loadGeography(url).then(tiles => { if (!signal.aborted) archive = tiles; });
  });
  const background = $derived(archive?.url === url ? archive : undefined);
  const layers = $derived(background && style && geographyLayers(background, style, preferences.value.networkOcean));
  const scene = $derived(networkScene(plan, { globe: projectionOverride, recorded: run?.outputs ?? [], switching: !!run?.hasSwitching, ...layers && { geography: layers } }));
  const space = $derived(scene.scene.space);
  const earth = $derived(earthSpace(space));
  const globe = $derived(typeof space === 'object' && 'earth' in space && space.earth.projection === 'globe');
  const document = $derived(opened.document);
  const empty = $derived(document.size === 0);
  const inspectionId = $props.id();
  const inspection = $derived.by(() => [[selected, 'Selected'], [hovered, 'Hovered']].flatMap(([ref, verb]) => {
    const row = ref && typeof ref !== 'string' ? document.get(ref) : null;
    if (!row) return [];
    const entry = entryOf(document, row);
    const membership = row.ref.collection === 'buses' ? session.partitionOf(row.ref.id) : '';
    return [verb + ': ' + entry.class + ' ' + entry.label + (entry.name ? ' (' + entry.name + ')' : '') +
      (membership ? ', ' + membership : '')];
  }).join('. '));
  const categoryLabels = $derived(scene.categories.map(group => group.title + ': ' + group.names.join(', ')).join('. '));
  const sources = $derived<Source[]>([...background ? [background] : [], ...run?.sources ?? []]);
  const pinned = $derived(preferences.value.resultsPinned);
  const host = new NetworkHost({
    case: () => opened, scene: () => scene, extra: () => sources, dock: () => pinned ? undocked : dock,
    pitch: () => preferences.value.defaultProjection === 'tilt' ? tilt : 0,
    listen,
  });
  const fault = $derived(active ? host.fault : '');
  const issues = $derived(active && host.opened ? [...scene.diagnostics, ...host.diagnostics] : []);
  $effect(() => { if (revealed || fault || plan.usesState) void session.readState(); });
  const drawn = $derived(host.drawn && revealed);
  const fittable = $derived(active && !host.stopped && !fault && revealed && !empty);
  const exportable = $derived(!host.stopped && !host.fault && !empty);
  let request = $state.raw<ExportRequest>();
  // Snapshot once the current scene has drawn, including samples requested by opening Export.
  $effect(() => {
    if (!exporting) { request = undefined; return; }
    if (request || !exportable || !drawn || !canvas) return;
    const current = session.simulation.run;
    if (current?.recorded && current.networkPending && !current.error) return;
    const view = host.opened?.view;
    if (!view) return;
    const played = run ?? undefined;
    const views = played?.plotViews;
    request = { view, canvas: [canvas.clientWidth, canvas.clientHeight], tables: host.framed(), ...played && { run: played },
      ...views?.length && played?.plot && { plot: { views, dock, pinned, time: !played.plot.x ? 'x' : !played.plot.y ? 'y' : null } } };
  });
  function listen(shown: CaseView) {
    const view = shown.view;
    view.on('hovered', ({ hit, trigger }) => {
      const ref = hit?.row.data === dataset ? refOf(hit.row) : null, element = active && ref && document.get(ref) ? ref : null;
      onhover(element);
      // The description is read when focus arrives; each step is said as it is taken.
      if (trigger.device !== 'keyboard') return;
      const entry = workspace.lookup(element);
      notices.step(entry ? `${entry.class} ${entry.label}` : '');
    });
    view.on('selection', ({ rows, trigger }) => {
      if (!trigger) return;
      const row = rows.find(row => row.data === dataset && row.ids.length), ref = row ? refOf({ table: row.table, id: row.ids[0]! }) : null;
      picked = ref;
      workspace.chooseOnCanvas(ref && document.get(ref) ? ref : null);
    });
    view.on('open', ({ hit }) => {
      if (hit.row.data !== dataset) return;
      const ref = refOf(hit.row);
      if (document.get(ref)) workspace.openElement(ref);
    });
    view.on('menu', ({ hits, trigger }) => {
      if (!canvas) return;
      const hit = hits.find(hit => hit.row.data === dataset && document.get(refOf(hit.row)));
      const ref = hit ? refOf(hit.row) : trigger.device === 'keyboard' ? selected : null, box = canvas.getBoundingClientRect();
      picked = ref;
      canvas.focus({ preventScroll: true });
      workspace.openMenu(ref, { x: box.left + trigger.point[0], y: box.top + trigger.point[1] }, 'network', [
        { label: 'Fit view', icon: 'fit', disabled: !fittable, run: () => {
          host.fit();
          queueMicrotask(() => canvas?.focus({ preventScroll: true }));
        } },
        { label: 'Export…', icon: 'export', disabled: !exportable, run: workspace.openExport },
      ]);
    });
    view.on('camera', camera => { if ('pitch' in camera) pitch = camera.pitch; });
  }
  const projection = $derived<'flat' | 'tilt' | 'globe'>(globe ? 'globe' : pitch >= 1 ? 'tilt' : 'flat');
  // The marks drawn, as their mappings resolve: what the header lists as mapped.
  function colorDomain(mark: string) {
    const index = scene.entries.findIndex(entry => entry?.mark.id === mark);
    return host.opened?.view.domains[index] ?? null;
  }
  export function controls() { return { colorDomain, projection, earth, ready: revealed, exportable, request, fault }; }
  export function project(next: 'flat' | 'tilt' | 'globe') {
    if (!revealed || (next === 'globe' && !earth) || next === projection) return;
    projectionOverride = next === 'globe';
    host.opened?.view.fly({ pitch: next === 'tilt' ? tilt : 0 });
  }
  // The camera is the page's: the tutorial hears of the tilt it asks for from here.
  $effect(() => { if (projection === 'tilt') workspace.tutorials.pass('tilt'); });
  $effect(() => {
    const view = host.opened?.view;
    if (view && active && run) return run.playhead.attach(view);
  });

  $effect(() => {
    const shown = active && !host.stopped, target = canvas;
    untrack(() => { host.activate(shown); if (shown) void host.show(target); });
  });
  // Hidden networks catch up with data and scene changes when shown.
  $effect(() => {
    const shown = host.opened;
    if (!active || host.stopped) return;
    opened; scene; sources;
    if (shown) untrack(() => host.update());
  });
  $effect(() => {
    if (!active || !host.opened || host.stopped) return;
    const inset = pinned ? undocked : dock;
    untrack(() => host.layout(inset));
  });
  $effect(() => {
    const view = host.opened?.view;
    if (!active || host.stopped || !view) return;
    const rows = rowsOf(document, selected);
    untrack(() => { view.selection = rows; });
  });
  $effect(() => {
    const view = host.opened?.view;
    if (!active) { untrack(() => onhover(null)); return; }
    if (!view || host.stopped) return;
    const row = rowsOf(document, hovered)[0];
    untrack(() => { view.hovered = row ? { data: row.data, table: row.table, id: row.ids[0]! } : null; });
  });
  // Pointer selection stays in place; selections from another control are revealed.
  $effect(() => {
    const ref = selected, view = host.opened?.view;
    if (!active || host.stopped || !view || !ref || sameReference(picked ?? null, ref)) return;
    untrack(() => {
      const row = rowsOf(document, ref)[0];
      if (row && sceneTables(scene).has(row.table))
        void view.fit({ reveal: { data: dataset, table: row.table, id: row.ids[0]! } }).catch(() => {});
    });
  });
  focusable('network', () => canvas?.focus({ preventScroll: true }));
  onDestroy(() => { onhover(null); host.destroy(); });
</script>

<div class="network-view">
  <span class="sr-only" id={inspectionId}>{inspection} {categoryLabels}</span>
  <canvas bind:this={canvas} hidden={!active} class:revealed aria-busy={active && !fault && !revealed} aria-label="Network view" aria-describedby={inspectionId} data-ready={drawn} tabindex="0" onblur={() => notices.step('')}></canvas>
  {#if active && background && style?.attribution}
    <small class="attribution">{style.attribution}</small>
  {/if}
  <LoadingBar busy={active && !fault && !empty && !revealed} label="Loading network" />
  {#if active && empty}
    <div class="view-message empty-message">
      <p>No network elements.</p>
    </div>
  {/if}
</div>

<style>
  .network-view, canvas { width: 100%; height: 100%; }
  .network-view { position: relative; container: canvas-view / inline-size; overflow: hidden; background: var(--color-bg); }
  canvas { display: block; opacity: 0; transition: opacity 240ms ease-out; }
  canvas.revealed { opacity: 1; }
  :global(:root[data-motion="reduce"]) canvas { transition: none; }
  canvas:focus-visible { outline-offset: calc(-1 * var(--focus-width)); }
  .attribution { position: absolute; bottom: var(--spacing-xs); right: var(--spacing-xs); max-width: 65%; overflow-wrap: anywhere;
    background: var(--color-bg); padding: 2px 5px; font: var(--type-caption); pointer-events: none; }
  .empty-message { pointer-events: none; }
</style>
