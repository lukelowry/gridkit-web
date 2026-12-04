<script lang="ts">
  import LoadingBar from '../ui/LoadingBar.svelte';
  import { watchNotice } from '../ui/toasts.svelte.js';
  import { onDestroy, untrack } from 'svelte';
  import { Data, type Source } from 'latkit';
  import type { CaseDocument, State, ElementRef } from '@gridkit/library';
  import { geographyOf, type GeographyLayer } from '../preferences/definitions.js';
  import type { NetworkLayers } from '../mappings/resolve.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import { earthSpace, paletteTokens } from '../mappings/defaults.js';
  import { categoryNames, type ColorScale } from '../ui/ramps.js';
  import { sampledFields, networkFields } from '../simulation/sampled.js';
  import type { RunSession } from '../simulation/run.svelte.js';
  import { optionReads } from '../domain/expressions.js';
  import { deviates, measureOf, measureUnit, outputMeasure } from '../domain/measure.js';
  import { colorScaleOf } from '../mappings/encoding.js';
  import { sameReference, entryOf } from '../domain/entries.js';
  import { themeColors } from '../ui/color.js';
  import { renderSignal } from '../ui/latkit.js';
  import { errorMessage, reload } from '../ui/errors.js';
  import type { MenuItem } from '../ui/menu.js';
  import { dataset, refOf, rowsOf, stateData, tables } from './data.js';
  import { networkPlan, networkScene, spaceOf, tablesOf, themeOf } from './scene.js';
  import type { ExportRequest } from './export.js';
  import type { CaseView } from './view.js';
  import { undocked, NetworkHost, type Dock } from './network-host.svelte.js';

  let { layers, document, state: selectedState, geographic, active, selected, hovered, onhover, preferences, run, submitted, onscale, dock = undocked, onselect, onopen, onmenu, onexport, exportable = $bindable(false) }: {
    document: CaseDocument; state: State | null;
    geographic: boolean;
    active: boolean;
    selected: ElementRef | null; hovered: ElementRef | null; onhover: (ref: ElementRef | null) => void;
    layers: NetworkLayers; preferences: PreferencesState;
    run: RunSession | null; submitted: RunSession | null;
    onscale?: (scale: ColorScale | null) => void;
    dock?: Dock;
    onselect: (ref: ElementRef | null) => void;
    onopen: (ref: ElementRef) => void;
    onmenu: (ref: ElementRef | null, at: { x: number; y: number }, local: MenuItem[]) => void;
    onexport: (request: ExportRequest, subject: string) => void;
    exportable?: boolean;
  } = $props();

  // A stopped runtime draws again only in a new page; anything else is worth another try in this one.
  watchNotice(() => active && fault ? 'Rendering is unavailable. ' + fault : '',
    () => ({ action: host.stopped ? reload : { label: 'Try rendering again', run: () => host.retry(canvas) } }));
  watchNotice(() => active && !fault ? geographyNotice : '');
  watchNotice(() => active && issues.length ? issues.map(issue => issue.path + ': ' + issue.message).join('\n') : '');
  const tilt = 45;
  let canvas = $state<HTMLCanvasElement>();
  let projectionOverride = $state<boolean>();
  let pitch = $state(0);
  // The geography under a map, a dataset for each of its files, and their tables, which the network fills, as its land and water
  // over its ocean, or draws as lines.
  let geography = $state.raw<readonly { readonly data: Data; readonly kind: GeographyLayer['kind'] }[]>([]);
  const geographyTables = $derived(geography.flatMap(({ data, kind }) => data.describe().tables.map(table => ({ table: [data.name, table.name] as const, kind }))));
  // Its files, which change only when the choice of them does.
  const geographyFiles = $derived(JSON.stringify(geographyOf(preferences.value)));
  let geographyNotice = $state('');
  let geographyPending = $state(false);
  let picked: ElementRef | null | undefined;

  // Normalize CSS colors for the UI's contrast calculations; the theme attribute is set before effects read this.
  const palette = $derived.by(() => { void preferences.theme; void preferences.contrast; return themeColors(paletteTokens); });
  const simulationActive = $derived(!!run);
  const optionsFor = (session: RunSession | null) => ({ layers, document, state: selectedState, preferences, palette, geographic,
    simulation: !!session });
  const base = $derived(networkPlan(optionsFor(null)));
  const requested = $derived(submitted ? networkPlan(optionsFor(submitted)) : null);
  // Publish the marks with their recordings. Changing quantity or basis can open new sources within the same run.
  let installed = $state.raw<{ session: RunSession; plan: typeof base }>();
  $effect.pre(() => {
    const session = submitted;
    if (!session || !requested) { installed = undefined; return; }
    const fields = requested.marks.flatMap(sampledFields);
    untrack(() => session.sample(fields));
    if (session === run && session.networkReady) installed = { session, plan: requested };
  });
  const plan = $derived(run && installed?.session === run ? installed.plan : base);
  const scene = $derived(networkScene({ ...optionsFor(run), globe: projectionOverride, recorded: run?.outputs ?? [], geography: geographyTables }, plan));
  // The buses' mark, whose colors tell the results.
  const colored = $derived(scene.entries.find(entry => entry?.mark.target.collection === 'buses')?.mark);
  // What the buses' colors mean while results play; latkit fits a colormap to the view's background.
  const scale = $derived.by<ColorScale | null>(() => {
    if (!simulationActive) return null;
    const mark = colored, read = colorScaleOf(mark?.options.color);
    if (!mark || !read) return null;
    const { output, basis } = measureOf(read.field);
    const info = networkFields(document, selectedState)(mark.target).find(field => field.id === output);
    const unit = measureUnit(info?.unit, basis), ground = themeOf(scene.scene);
    return { name: `${info?.label ?? output}${unit ? ` (${unit})` : ''}`, map: read.map, domain: read.domain, signed: deviates(outputMeasure(read.field)),
      fit: { ...typeof ground?.background === 'string' && { background: ground.background }, contrast: ground?.contrast ?? 4.5 } };
  });
  $effect(() => { const shown = scale; untrack(() => onscale?.(shown)); });
  const space = $derived(scene.scene.space);
  const earth = $derived(earthSpace(space));
  const globe = $derived(typeof space === 'object' && 'earth' in space && space.earth.projection === 'globe');
  const empty = $derived(document.size === 0);
  const inspectionId = $props.id();
  const inspection = $derived.by(() => [[selected, 'Selected'], [hovered, 'Hovered']].flatMap(([ref, verb]) => {
    const row = ref && typeof ref !== 'string' ? document.get(ref) : null;
    if (!row) return [];
    const entry = entryOf(document, row);
    return [verb + ': ' + entry.class + ' ' + entry.label + (entry.name ? ' (' + entry.name + ')' : '')];
  }).join('. '));
  const categoryLabels = $derived(scene.entries.flatMap(entry => {
    const mark = entry?.mark, color = mark?.options.color;
    const map = color && typeof color === 'object' && 'colormap' in color ? color.colormap : null;
    if (!mark || mark.options.legend === null || !map || typeof map !== 'object' || map.kind !== 'categorical' || !Array.isArray(map.colors)) return [];
    return [mark.id + ': ' + categoryNames(map).join(', ')];
  }).join('. '));
  const rows = $derived(tables(document));
  const usesState = $derived(plan.marks.some(mark => Object.entries(mark.options).some(([key, node]) =>
    [...optionReads(key, node).fields].some(id => id.startsWith('state.')))));
  const stateSource = $derived(selectedState && usesState ? stateData(document, selectedState) : null);
  $effect(() => { const data = stateSource; return () => data?.destroy(); });
  const extra = (): Source[] => [...stateSource ? [stateSource] : [], ...geography.map(layer => layer.data), ...run?.sources ?? []];
  const host = new NetworkHost({
    document: () => document, scene: () => scene, rows: () => rows, extra, dock: () => dock,
    pitch: () => preferences.value.defaultProjection === 'tilt' ? tilt : 0,
    listen,
  });
  const fault = $derived(active ? host.fault : '');
  const issues = $derived(active && host.opened ? [...scene.diagnostics, ...host.diagnostics] : []);
  const fittable = $derived(active && !host.stopped && !fault && host.ready && !empty);
  $effect(() => { exportable = fittable; });
  export function exportShown() { if (fittable) exportView(); }
  function exportView() {
    const opened = host.opened;
    if (!opened || !canvas) return;
    const played = simulationActive && run ? run : undefined;
    const plot = played && [...played.playhead.views].find(view => spaceOf(view.scene) === 'plot');
    onexport({ view: opened.view, canvas: [canvas.clientWidth, canvas.clientHeight], tables: host.framed(), ...played && { run: played },
      ...plot && { plot: { view: plot, dock } } }, 'network');
  }
  function listen(opened: CaseView) {
    const view = opened.view;
    view.on('hovered', ({ hit }) => {
      const ref = hit?.row.data === dataset ? refOf(hit.row) : null;
      onhover(active && ref && document.get(ref) ? ref : null);
    });
    view.on('selection', ({ rows, trigger }) => {
      if (!trigger) return;
      const row = rows.find(row => row.data === dataset && row.ids.length), ref = row ? refOf({ table: row.table, id: row.ids[0]! }) : null;
      picked = ref;
      onselect(ref && document.get(ref) ? ref : null);
    });
    view.on('open', ({ hit }) => {
      if (hit.row.data !== dataset) return;
      const ref = refOf(hit.row);
      if (document.get(ref)) onopen(ref);
    });
    view.on('menu', ({ hits, trigger }) => {
      if (!canvas) return;
      const hit = hits.find(hit => hit.row.data === dataset && document.get(refOf(hit.row)));
      const ref = hit ? refOf(hit.row) : trigger.device === 'keyboard' ? selected : null, box = canvas.getBoundingClientRect();
      picked = ref;
      canvas.focus({ preventScroll: true });
      onmenu(ref, { x: box.left + trigger.point[0], y: box.top + trigger.point[1] }, [
        { label: 'Fit view', icon: 'fit', disabled: !fittable, run: () => {
          host.fit();
          queueMicrotask(() => canvas?.focus({ preventScroll: true }));
        } },
        { label: 'Export…', icon: 'export', disabled: !fittable, run: exportView },
      ]);
    });
    view.on('camera', camera => { if ('pitch' in camera) pitch = camera.pitch; });
  }
  const projection = $derived<'flat' | 'tilt' | 'globe'>(globe ? 'globe' : pitch >= 1 ? 'tilt' : 'flat');
  // The marks drawn, as their mappings resolve: what the header lists as mapped.
  const marks = $derived(scene.entries.flatMap(entry => entry ? [entry.mark] : []));
  export function controls() { return { projection, earth, ready: host.ready, marks, inherited: plan.inherited }; }
  export function project(next: 'flat' | 'tilt' | 'globe') {
    if (!host.ready || (next === 'globe' && !earth) || next === projection) return;
    projectionOverride = next === 'globe';
    host.opened?.view.fly({ pitch: next === 'tilt' ? tilt : 0 });
  }
  $effect(() => {
    const opened = host.opened;
    if (opened && active && run) return run.playhead.attach(opened.view);
  });

  $effect(() => {
    const shown = active && !host.stopped, target = canvas;
    untrack(() => { host.activate(shown); if (shown) void host.show(target); });
  });
  // Hidden networks catch up with data and scene changes when shown.
  $effect(() => {
    const opened = host.opened;
    if (!active || host.stopped) return;
    scene; rows; extra();
    if (opened) untrack(() => host.update());
  });
  $effect(() => { if (active) host.applyInsets(); });
  $effect(() => {
    const opened = host.opened;
    if (!active || host.stopped || !opened) return;
    const rows = rowsOf(document, selected);
    untrack(() => { opened.view.selection = rows; });
  });
  $effect(() => {
    const opened = host.opened;
    if (!active) { untrack(() => onhover(null)); return; }
    if (!opened || host.stopped) return;
    const row = rowsOf(document, hovered)[0];
    untrack(() => { opened.view.hovered = row ? { data: row.data, table: row.table, id: row.ids[0]! } : null; });
  });
  // Pointer selection stays in place; selections from another control are revealed.
  $effect(() => {
    const ref = selected, opened = host.opened;
    if (!active || host.stopped || !opened || !ref || sameReference(picked ?? null, ref)) return;
    untrack(() => {
      const row = rowsOf(document, ref)[0];
      if (row && tablesOf(scene).has(row.table))
        void opened.view.fit({ reveal: { data: dataset, table: row.table, id: row.ids[0]! } }).catch(() => {});
    });
  });
  // The canvas fades in once its case is framed, with the geography it draws over, so land never appears under a drawn
  // network; a geography still arriving is waited for a moment only.
  let revealed = $state(false);
  $effect(() => {
    if (!host.presented) { revealed = false; return; }
    if (!geographyPending) { revealed = true; return; }
    const late = setTimeout(() => { revealed = true; }, 800);
    return () => clearTimeout(late);
  });
  /** Drawn complete and shown: what anything waiting on the network waits for. */
  const drawn = $derived(host.ready && revealed);
  const geographyRequested = $derived(active || !!host.opened);
  $effect(() => {
    const files = JSON.parse(geographyFiles) as GeographyLayer[];
    geographyNotice = ''; geographyPending = false;
    if (!geographyRequested || host.stopped || !earth || !files.length) return;
    const abort = new AbortController(), loaded: Data[] = [];
    geographyPending = true;
    const signal = renderSignal(abort.signal);
    void (async () => {
      try {
        const read = await Promise.all(files.map(async ({ url, kind }, index) => {
          const data = await Data.read(url, { name: `geography-${index}`, signal });
          // A file read after the choice changed is freed at once.
          if (abort.signal.aborted) { data.destroy(); throw abort.signal.reason; }
          loaded.push(data);
          return { data, kind };
        }));
        // The network view takes them, then the scene drawing them, once shown.
        geography = read;
        geographyNotice = '';
      } catch (error) {
        if (!abort.signal.aborted) {
          geographyNotice = 'Geography unavailable. ' + errorMessage(error);
          geographyPending = false; abort.abort();
          for (const data of loaded.splice(0)) data.destroy();
        }
      } finally { if (!abort.signal.aborted) geographyPending = false; }
    })();
    return () => {
      abort.abort(); geographyPending = false;
      // The view keeps the versions it holds until the scene without geography marks replaces it.
      geography = [];
      for (const data of loaded) data.destroy();
    };
  });

  onDestroy(() => {
    onhover(null); host.destroy();
    for (const { data } of geography) data.destroy();
  });
</script>

<div class="network-view">
  <span class="sr-only" id={inspectionId}>{inspection} {categoryLabels}</span>
  <canvas bind:this={canvas} hidden={!active} class:revealed aria-busy={active && !fault && (!drawn || geographyPending)} aria-label="Network view" aria-describedby={inspectionId} data-ready={drawn} tabindex="0"></canvas>
  <LoadingBar busy={active && !fault && !empty && (!drawn || geographyPending)} label="Loading network" />
  {#if active && empty}
    <div class="view-message empty-message">
      <p>This case contains no network elements.</p>
      <span>Open a populated case to view its network.</span>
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
  .empty-message { pointer-events: none; }
  .empty-message span { font: var(--type-compact); }
</style>
