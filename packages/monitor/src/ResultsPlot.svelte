<script lang="ts">
  import { elementLabel } from 'case';
  import type { ElementRef } from 'formats';
  import { View, type Camera, type Hit } from 'latkit';
  import { latkit, menuTarget, renderSignal } from 'renderer';
  import type { TimeRange } from 'solver';
  import { getAbortSignal, onMount } from 'svelte';
  import { errorMessage, getNotices } from 'ui';
  import type { Viewport } from './camera.svelte.js';
  import type { Monitor } from './monitor.svelte.js';
  import { colorRead, describe, elementAt, elementOf, readingOf, readoutOf, rowOf, stepped } from './plot.js';

  let { monitor, selected, hovered, onhover, onselect, onopen, onmenu, ontimerange, onretry }: {
    monitor: Monitor; selected: ElementRef | null; hovered: ElementRef | null;
    onhover: (ref: ElementRef | null) => void;
    onselect: (ref: ElementRef | null) => void;
    onopen: (ref: ElementRef) => void;
    onmenu: (ref: ElementRef, at: { readonly x: number; readonly y: number }) => void;
    /** The times on screen, also as they follow playback; null while time runs along no axis. */
    ontimerange: (range: TimeRange | null) => void;
    /** Draws the plot again in a new view, once this one cannot draw. */
    onretry: () => void;
  } = $props();
  const notices = getNotices(), inspectionId = $props.id();
  const { run, plot, camera } = $derived(monitor);
  /** The plot, where it draws the case's elements: only those are hovered, selected and opened. */
  const elements = $derived(plot && !stepped(plot) ? plot : null);
  const sources = $derived(plot && run ? [...run.recording.sources, ...run.steps ? [run.steps] : []] : []);
  let canvas: HTMLCanvasElement;
  let view = $state.raw<View>();
  let error = $state('');
  /** Why results the plot draws are missing, until they are read: latkit reads them again on its own, after a wait. */
  let missing = $state('');
  let invalid = $state('');
  /** Whether the plot shows: from the first frame that draws what the run recorded, never as axes with nothing on them. */
  let drawn = $state(false), moving = $state(false);
  const recorded = $derived(!!plot);
  const busy = $derived(!error && (monitor.pending || recorded && !drawn || moving));
  let typography = $state.raw<{ font: string; size: number }>();
  const scene = $derived(monitor.scene(typography));
  let hit = $state.raw<Hit | null>(null), below = $state(false);
  let following = $state(false);
  let commanded: { view: View; camera: Viewport | undefined } | undefined;
  export function focus() { canvas.focus({ preventScroll: true }); }

  const inspection = $derived(elements ? Object.entries({ Selected: selected, Hovered: hovered }).flatMap(([name, ref]) => {
    const element = elementOf(elements, ref);
    return element ? [name + ': ' + elementLabel(element)] : [];
  }).join('. ') : '');
  const readout = $derived(plot && readoutOf(plot, hovered, hit)), row = $derived(readout?.row);
  const color = $derived(elements && colorRead(elements));
  /** The hovered sample's color, which is read of the run in full precision and arrives later. */
  let colored = $state<number | null>(null);
  $effect(() => {
    colored = null;
    if (!run || !color || !hovered || row === undefined) return;
    const signal = getAbortSignal();
    void run.recording.valueAt(color, hovered, row, signal).then(value => { if (!signal.aborted) colored = value; }, () => {});
  });

  const nativeCamera = ({ x, y, follow }: Viewport): Camera | undefined =>
    x ? { x: [...x], y: y ? [...y] : null, follow: follow ?? null } : undefined;
  /** Fits the values again. latkit keeps the range it shows while new ones fill a third of it, and measures afresh once a range set is taken away. */
  function measure(live: View) {
    const [x, y, , height] = live.area, top = live.position([x, y]), bottom = live.position([x, y + height]);
    if (!top || !bottom) return;
    live.camera = { y: [bottom[1], top[1]] };
    live.camera = { y: null };
  }
  /** Moves the camera as commanded: a plot of `[x, y]` without an x range frames what it draws, and keeps a y range set. */
  async function command(live: View, target: Viewport, signal: AbortSignal) {
    const camera = nativeCamera(target);
    if (camera) {
      live.camera = camera;
      if (!target.y) { await live.done({ signal }); measure(live); }
      return;
    }
    const framed = await live.fit(undefined, { signal });
    signal.throwIfAborted();
    if (target.y && framed && 'x' in framed) live.camera = { x: framed.x, y: [...target.y], follow: null };
  }
  let reported: TimeRange | undefined;
  function report(live: View) {
    const camera = live.camera;
    if (plot?.x || !('x' in camera)) return;
    const [from, to] = camera.x;
    if (reported?.[0] === from && reported[1] === to) return;
    reported = [from, to];
    ontimerange(reported);
  }

  onMount(() => {
    let live: View | undefined;
    const listeners: (() => void)[] = [], life = new AbortController(), signal = renderSignal(life.signal);
    // Resolve the shared caption role once and on resize, never on playback frames.
    const readTypography = () => {
      const css = getComputedStyle(canvas), font = css.fontFamily, size = parseFloat(css.fontSize);
      if (typography?.font !== font || typography?.size !== size) typography = { font, size };
    };
    readTypography();
    const observer = new ResizeObserver(readTypography);
    observer.observe(canvas);
    void (async () => {
      try {
        const gpu = await latkit(signal);
        signal.throwIfAborted();
        const { opening } = monitor, first = camera, framing = nativeCamera(opening);
        // Without a camera, the view frames what it draws.
        live = await View.create(canvas, scene, { gpu, signal, interactivePixelRatio: 1.5, sources, ...framing && { camera: framing } });
        if (signal.aborted) { live.destroy(); live = undefined; signal.throwIfAborted(); return; }
        following = !!opening.follow;
        if (!framing && opening.y) await command(live, opening, signal);
        if (life.signal.aborted) return;
        commanded = { view: live, camera: first };
        const refAt = (row: Hit['row'] | null) => elements && elementAt(elements, row)?.ref || null;
        listeners.push(
          live.on('menu', event => {
            const ref = menuTarget(event, row => refAt(row) ?? undefined, elements && elementOf(elements, selected) ? selected : null);
            if (!ref) return;
            const [x, y] = event.trigger.point, box = canvas.getBoundingClientRect();
            focus();
            onmenu(ref, { x: box.left + x, y: box.top + y });
          }),
          live.on('at', at => run?.clock.seek(at)),
          live.on('click', ({ hit }) => { if (plot?.x && hit.sample && refAt(hit.row)) run?.clock.seek(hit.sample.at); }),
          live.on('open', ({ hit }) => {
            const ref = refAt(hit.row);
            if (ref) onopen(ref);
          }),
          live.on('hovered', event => {
            hit = event.hit;
            below = !!hit && event.trigger.point[1] < canvas.clientHeight / 2;
            onhover(refAt(hit?.row ?? null));
            // The description is read when focus arrives; each step is said as it is taken.
            if (event.trigger.device === 'keyboard') notices.step(readout ? [readout.label, ...readout.values, readout.at].filter(Boolean).join(', ') : '');
          }),
          live.on('selection', ({ rows, trigger }) => {
            if (!trigger || !elements || elements.band) return;
            const picked = rows.map(({ data, table, ids }) => ids.length ? refAt({ data, table, id: ids[0]! }) : null).find(Boolean);
            onselect(picked ?? null);
          }),
          live.on('area', () => report(live!)),
          live.on('camera', next => {
            if (!('x' in next)) return;
            following = !!next.follow;
            report(live!);
            monitor.viewport({ x: [...next.x], y: next.y ? [...next.y] : null, follow: next.follow ?? null });
          }),
          // A file of the recording that could not be read is listed under its name until it is.
          live.on('failures', failures => {
            const reads: string[] = [], settings: string[] = [];
            for (const { steps, path, code, reason, message } of failures) {
              if (code === 'io' || sources.some(({ name }) => name === steps?.[0] || name === path)) reads.push(reason);
              else settings.push(message);
            }
            missing = reads.join('. '); invalid = settings.join('. ');
          }),
          live.on('error', failure => { error = failure.message; }));
        view = live;
      } catch (cause) { if (!life.signal.aborted) error = errorMessage(cause); }
    })();
    return () => { life.abort(); onhover(null); ontimerange(null); observer.disconnect(); listeners.forEach(off => off()); live?.destroy(); };
  });
  $effect(() => { if (view && view.scene !== scene) view.scene = scene; });
  // Keep the view mounted between runs. Only the marks and their data come and go.
  $effect(() => {
    const current = view?.sources;
    if (view && current && (current.length !== sources.length || sources.some((source, i) => source !== current[i]))) view.sources = [...sources];
  });
  $effect(() => {
    const live = view;
    drawn = false;
    if (!live || !recorded) return;
    // No deadline: a page in the background draws no frames until it is seen.
    const signal = getAbortSignal();
    void live.done({ signal }).then(() => { if (!signal.aborted) drawn = true; }, () => {});
  });
  $effect(() => {
    const row = elements && rowOf(elements, selected);
    if (view) view.selection = row ? [{ data: row.data, table: row.table, ids: [row.id] }] : [];
  });
  $effect(() => { if (view) view.hovered = elements && rowOf(elements, hovered); });
  $effect(() => { if (view) return run?.clock.attach(view); });
  // Only a command moves the camera: Fit, a new measure, other axes, or a new run.
  $effect(() => {
    const live = view, next = camera;
    if (!live || !next || commanded?.view === live && commanded.camera === next) return;
    const life = getAbortSignal(), signal = renderSignal(life);
    hit = null;
    moving = true;
    following = !!next.follow;
    commanded = { view: live, camera: next };
    void command(live, next, signal)
      .then(() => live.done({ signal }))
      .then(() => { if (!life.aborted) report(live); })
      .catch(cause => { if (!life.aborted) error = errorMessage(cause); })
      .finally(() => { if (commanded?.camera === next) moving = false; });
  });
  // Following changes the effective x range without a camera event. Read it after the native frame.
  $effect(() => {
    if (!view || !following) return;
    void run?.clock.time;
    report(view);
  });
  notices.watch(() => error ? 'Plot failed. ' + error : '', () => ({ action: { label: 'Retry plot', run: onretry } }));
  notices.watch(() => invalid ? 'Plot error. ' + invalid : '');
  // It clears once they are read; Retry reads them at once rather than after latkit's wait, up to a minute.
  notices.watch(() => !error && missing ? 'Incomplete plot data. ' + missing : '',
    () => ({ action: { label: 'Retry', run: () => { for (const source of sources) if ('refresh' in source) source.refresh(); } } }));
</script>

<div class="plot-canvas">
  <span class="sr-only" id={inspectionId}>{inspection}</span>
  <canvas bind:this={canvas} class:revealed={drawn} tabindex={error ? -1 : 0} aria-busy={busy} aria-describedby={inspectionId}
    onblur={() => notices.step('')} aria-label={describe(plot)}></canvas>
  <output class={['trace-detail', { below }]} aria-label="Hovered series" aria-live="off" hidden={!readout}>
    {#if readout}
      {@const values = colored !== null && color ? [...readout.values, readingOf(color, colored)] : readout.values}
      <bdi>{readout.label}</bdi> <span>{values.join(', ')}</span> <span>{readout.at}</span>
    {/if}
  </output>
</div>

<style>
  .plot-canvas { position: relative; height: 100%; min-height: 0; }
  canvas { display: block; width: 100%; height: 100%; font: var(--type-caption); opacity: 0; }
  canvas.revealed { opacity: 1; }
  .trace-detail {
    position: absolute; inset-block-start: var(--spacing-xs); inset-inline-end: var(--spacing-sm);
    max-width: calc(100% - 2 * var(--spacing-sm)); padding: var(--spacing-2xs) var(--spacing-compact);
    border-radius: var(--radius-sm); pointer-events: none; background: var(--color-surface-1);
    font: var(--type-caption); font-variant-numeric: tabular-nums; color: var(--color-text-2);
    text-align: end; overflow-wrap: anywhere;
  }
  .trace-detail.below { inset-block: auto var(--spacing-xs); }
  .trace-detail bdi { color: var(--color-text-1); font-weight: var(--weight-emphasis); }
  .trace-detail span:not(:empty) { margin-inline-start: var(--spacing-xs); }
</style>
