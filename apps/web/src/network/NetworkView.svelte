<script lang="ts">
  import {
    dataset, earthSpace, entryOf, networkScene, refOf, rowsOf, sameReference, sceneTables, type Dock,
  } from 'workspace';
  import LoadingBar from '../ui/LoadingBar.svelte';
  import { onDestroy, untrack } from 'svelte';
  import type { Source } from 'latkit';
  import type { ElementRef } from 'solver';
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
  const opened = $derived(session.case!);
  // The run whose results are shown.
  const run = $derived(session.shown);

  // A stopped runtime draws again only in a new page; anything else is worth another try in this one.
  notices.watch(() => active && fault ? 'Rendering is unavailable. ' + fault : '',
    () => ({ action: host.stopped ? reload : { label: 'Try rendering again', run: () => host.retry(canvas) } }));
  notices.watch(() => caseIssues.length ? caseIssues.map(issue => issue.path + ': ' + issue.message).join('\n') : '');
  const tilt = 45;
  let canvas = $state<HTMLCanvasElement>();
  let projectionOverride = $state<boolean>();
  let pitch = $state(0);
  let picked: ElementRef | null | undefined;

  const plan = $derived(session.drawnPlan);
  // Show the case at its fitted camera, then ask for the geography under that camera.
  const revealed = $derived.by((): boolean => host.presented && host.ready);
  const layers = $derived(earthSpace(plan.space) && revealed && session.geography.layers.length ? session.geography.layers : undefined);
  const scene = $derived(networkScene(plan, { globe: projectionOverride, recorded: run?.outputs ?? [], ...layers && { geography: layers } }));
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
  const sources = $derived<Source[]>([...layers ? session.geography.sources : [], ...run?.sources ?? []]);
  const pinned = $derived(preferences.value.resultsPinned);
  const host = new NetworkHost({
    case: () => opened, scene: () => scene, extra: () => sources, dock: () => pinned ? undocked : dock,
    pitch: () => preferences.value.defaultProjection === 'tilt' ? tilt : 0,
    listen,
  });
  const fault = $derived(active ? host.fault : '');
  const issues = $derived(active && host.opened ? [...scene.diagnostics, ...host.diagnostics] : []);
  const mapVisible = $derived(active && earth && revealed);
  const geographyIssue = $derived(issues.find(issue => issue.path === 'geography'));
  const caseIssues = $derived(issues.filter(issue => issue.path !== 'geography'));
  // Latkit retries individual tiles. Give a transient failure time to recover before showing it.
  const failedMap = $derived(mapVisible && layers && !fault && geographyIssue ? opened : null);
  let showMapIssue = $state(false);
  $effect(() => {
    if (!failedMap) return;
    const timer = setTimeout(() => { showMapIssue = true; }, 3_000);
    return () => { clearTimeout(timer); showMapIssue = false; };
  });
  $effect(() => { if (revealed || fault || plan.usesState) void session.readState(); });
  const drawn = $derived(host.drawn && revealed);
  const fittable = $derived(active && !host.stopped && !fault && revealed && !empty);
  const exportable = $derived(fittable && host.drawn);
  export function exportShown() {
    const view = host.opened?.view;
    if (!exportable || !view || !canvas) return;
    const played = run ?? undefined;
    const views = played?.plotViews;
    workspace.openExport({ view, canvas: [canvas.clientWidth, canvas.clientHeight], tables: host.framed(), ...played && { run: played },
      ...views?.length && played?.displayedPlot && { plot: { views, dock, pinned, time: !played.displayedPlot.x ? 'x' : !played.displayedPlot.y ? 'y' : null } } }, 'network');
  }
  function listen(shown: CaseView) {
    const view = shown.view;
    view.on('hovered', ({ hit }) => {
      const ref = hit?.row.data === dataset ? refOf(hit.row) : null;
      onhover(active && ref && document.get(ref) ? ref : null);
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
        { label: 'Export…', icon: 'export', disabled: !exportable, run: exportShown },
      ]);
    });
    view.on('camera', camera => { if ('pitch' in camera) pitch = camera.pitch; });
  }
  const projection = $derived<'flat' | 'tilt' | 'globe'>(globe ? 'globe' : pitch >= 1 ? 'tilt' : 'flat');
  // The marks drawn, as their mappings resolve: what the header lists as mapped.
  export function controls() { return { projection, earth, scale: scene.scale, ready: revealed, exportable }; }
  export function project(next: 'flat' | 'tilt' | 'globe') {
    if (!revealed || (next === 'globe' && !earth) || next === projection) return;
    projectionOverride = next === 'globe';
    host.opened?.view.fly({ pitch: next === 'tilt' ? tilt : 0 });
  }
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
  <canvas bind:this={canvas} hidden={!active} class:revealed aria-busy={active && !fault && !revealed} aria-label="Network view" aria-describedby={inspectionId} data-ready={drawn} tabindex="0"></canvas>
  {#if showMapIssue && failedMap && geographyIssue}
    <div class="map-issue">
      <span role="status" title={geographyIssue.message}>Map background incomplete.</span>
      <button type="button" onclick={() => session.geography.retry()}>Try map again</button>
    </div>
  {/if}
  {#if mapVisible && session.geography.attribution}
    <small class="attribution">{session.geography.attribution}</small>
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
  .map-issue { position: absolute; top: var(--spacing-sm); left: var(--spacing-sm); right: var(--spacing-sm);
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-sm); width: fit-content;
    max-width: calc(100% - 2 * var(--spacing-sm)); padding: var(--spacing-xs) var(--spacing-sm);
    background: var(--color-bg); font: var(--type-caption); }
  .map-issue button { font: inherit; text-decoration: underline; }
  .attribution { position: absolute; bottom: var(--spacing-xs); right: var(--spacing-xs); max-width: 65%; overflow-wrap: anywhere;
    background: var(--color-bg); padding: 2px 5px; font: var(--type-caption); pointer-events: none; }
  .empty-message { pointer-events: none; }
</style>
