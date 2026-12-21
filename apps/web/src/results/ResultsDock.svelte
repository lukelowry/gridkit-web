<script lang="ts">
  import { tick, untrack } from 'svelte';
  import {
    fileName, measureUnit, referenced, speeds, traceColorSource, type Command, type MenuItem, type MonitorOptions, type PlotAxis,
    type Preferences,
  } from 'workspace';
  import type { ArtifactName, TimeRange } from 'solver';
  import { getSession, getWorkspace } from '../context.js';
  import ResultsPlot from './ResultsPlot.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import DockPanel from '../ui/DockPanel.svelte';
  import MappingPopover from '../network/mappings/MappingPopover.svelte';
  import Menu from '../ui/Menu.svelte';
  import TraceMappings from './TraceMappings.svelte';
  import TraceScale from './TraceScale.svelte';
  import { tutorial } from '../ui/tutorial.js';

  let { side, collapsed = $bindable(false), controls = $bindable(0), movable, onclose }: {
    side: Preferences['dockSide']; collapsed?: boolean; controls?: number; movable: boolean; onclose: () => void;
  } = $props();
  const workspace = getWorkspace(), { preferences } = workspace, session = getSession(), { simulation } = session;
  /** Where the results shown ran from, while a run would now start elsewhere. */
  const source = $derived(session.runSource);
  const monitor = $derived(session.monitor);
  const run = $derived(simulation.run!);
  const follows = { '': 'Fixed', trail: 'Trail', grow: 'Grow', page: 'Page', center: 'Center' } as const;
  /** A few common values and the one drawn with, as a site may set any. */
  const presets = (values: readonly number[], current: number) => [...new Set([...values, current])].sort((a, b) => a - b);
  // How the plot draws: each choice applies at once, over the site's defaults, until reset.
  const set = (change: Partial<MonitorOptions>) => preferences.setPlot({ ...preferences.plot, ...change });
  const style = $derived.by<MenuItem[]>(() => {
    const { trace } = run;
    const { mode, canGroup, canFillToZero } = trace.resolveDisplay(monitor.display);
    const grouped = mode === 'range', automatic = monitor.display === 'auto';
    const toggle = (label: string, key: 'grid' | 'ahead'): Command =>
      ({ label, checked: monitor[key], toggles: true, run: () => set({ [key]: !monitor[key] }) });
    const choose = <K extends 'interpolation' | 'groupBy'>(key: K, labels: Record<MonitorOptions[K], string>, disabled: boolean): Command[] =>
      (Object.entries(labels) as [MonitorOptions[K], string][]).map(([value, label]) =>
        ({ label, checked: monitor[key] === value, disabled, run: () => set({ [key]: value }) }));
    return [
      { label: grouped ? 'Show individual lines' : 'Show range and mean', icon: 'scale', tutorial: grouped ? undefined : 'range',
        disabled: !canGroup, run: () => set({ display: grouped ? 'lines' : 'range' }) },
      { label: 'Trace', icon: 'theme', groups: [
        [{ label: 'Automatic display', checked: automatic, toggles: true, disabled: !canGroup,
          run: () => set({ display: automatic ? mode : 'auto' }) },
        { label: 'Fill to zero', checked: canFillToZero && monitor.fillToZero, toggles: true,
          disabled: !canFillToZero, run: () => set({ fillToZero: !monitor.fillToZero }) }],
        { label: 'Width', items: presets([1, 1.5, 2, 3], monitor.width).map(width =>
          ({ label: `${width} px`, checked: monitor.width === width, run: () => set({ width }) })) },
        { label: 'Interpolation', items: choose('interpolation', { linear: 'Linear', stepBefore: 'Step before', stepAfter: 'Step after' }, !!trace.axes.x) },
        { label: 'Range grouping', items: choose('groupBy', { all: 'All series', class: 'By class' }, !grouped) },
      ] },
      { label: 'Time range', icon: 'next', detail: follows[monitor.follow ?? ''], groups: [
        Object.entries(follows).map(([follow, label]) =>
          ({ label, checked: (monitor.follow ?? '') === follow, disabled: !!run.trace.axes.x, run: () => set({ follow: (follow || null) as MonitorOptions['follow'] }) })),
        { label: 'Window', items: presets([5, 10, 20, 60], monitor.windowSeconds).map(windowSeconds =>
          ({ label: `${windowSeconds} s`, checked: monitor.windowSeconds === windowSeconds, disabled: !!run.trace.axes.x || !monitor.follow, run: () => set({ windowSeconds }) })) },
        [toggle('Draw ahead of playhead', 'ahead')],
      ] },
      toggle('Grid lines', 'grid'),
      { label: 'Discard results', icon: 'remove', disabled: run.busy, run: () => {
        simulation.close();
        onclose();
        void workspace.notices.announce('Results discarded.');
      } },
      { label: 'Reset plot settings', icon: 'undo', disabled: !preferences.plot, run: () => preferences.setPlot(undefined) },
    ];
  });
  const artifacts: Record<ArtifactName, string> = { results: 'Results', log: 'Log' };
  // What the run made, and what it was given, which the solver settings may since have left: a solver file to keep beside its case.
  const downloads = $derived<Command[]>([
    ...run.artifacts.map((artifact): Command => {
      const label = artifacts[artifact.name];
      const prefix = artifact.name === 'results' && run.status.state !== 'completed' ? 'partial ' : '';
      const item = prefix ? { ...artifact, file: fileName(prefix.trim() + '-' + artifact.file) } : artifact;
      return { label: 'Download ' + prefix + label.toLowerCase(), icon: 'download', run: () => workspace.download(item, label) };
    }),
    { label: "Download run's solver file", icon: 'download', run: () => { void workspace.download(run.solverDownload, 'Solver file'); } },
  ]);
  const origin = $derived(source?.state);
  const from = $derived(origin ? `Results from ${origin}${source?.settings ? ' with earlier solver settings' : ''}.` : '');
  const plot = $derived(run.plot);
  const time = $derived(run.playhead.time);
  function plotTitle({ x, y }: typeof run.trace.axes, basis: typeof run.trace.basis) {
    const vertical = y ? run.trace.label(y, measureUnit(y.unit, basis)) : 'Time';
    return x ? vertical + ' vs ' + run.trace.label(x, x.unit) : y ? vertical : 'Results';
  }
  const requested = $derived(plotTitle(run.trace.axes, run.trace.basis));
  const plotLabel = $derived(plot ? plotTitle(plot, plot.basis) : requested);
  const signals = $derived(run.trace.signals);
  const viewerReady = $derived(!run.openingError && !run.openingResults);
  const canPlay = $derived(run.recorded && viewerReady);
  // State can still read individual samples when the browser cannot open a plot recording.
  const canSeek = $derived(run.recorded && (viewerReady || !!run.values));
  type Detail = { label: string; value: string; at: string };
  let detail = $state.raw<Detail | null>(null);
  let measured = $state.raw<PlotAxis | null>(null);
  let colorDomain = $state.raw<[number, number] | null>(null);
  const colorSource = $derived(plot ? traceColorSource(monitor.colorBy, plot.x, plot.y, plot.color, plot.basis) : null);
  const colorEnds = $derived<[number, number] | null>(colorSource?.time ? [...run.timeline] : colorDomain);
  const domain = $derived<TimeRange>(plot && !plot.x && measured ? [measured.from, measured.to] : run.timeline);
  const span = $derived(Math.max(domain[1] - domain[0], Number.EPSILON));
  const fraction = (at: number) => Math.min(1, Math.max(0, (at - domain[0]) / span));
  const percent = (at: number) => `${fraction(at) * 100}%`;
  const marks = $derived(run.events.filter(event => event.time >= domain[0] && event.time <= domain[1]));
  const seconds = (at: number) => at.toFixed(2);
  const deviating = $derived(referenced(run.trace.basis));
  const measuredFrom = $derived(run.trace.reference ?? run.range[0]);
  let attempt = $state(0);
  let plotView = $state<{ focus(): void }>();
  async function retryPlot() {
    attempt++;
    await tick();
    plotView?.focus();
  }
  let toolbarHeight = $state(0), barHeight = $state(0), timelineHeight = $state(0), playbackHeight = $state(0);
  // With the border above the toolbar and the one above the plot.
  $effect(() => { controls = toolbarHeight + barHeight + timelineHeight + playbackHeight + 2; });
  let scrubber = $state<HTMLInputElement>();
  // Bounds before the value, together: a value outside earlier bounds was clamped to them, and would stay there.
  $effect(() => {
    if (!scrubber) return;
    scrubber.min = String(domain[0]); scrubber.max = String(domain[1]);
    untrack(() => { scrubber!.value = String(run.playhead.time); });
  });
  // Every frame while time moves, so it writes only the value.
  $effect(() => { if (scrubber) scrubber.value = String(time); });
  /** The rail spans what the plot draws, which may end at the playhead: keys step through everything recorded. */
  function stepTime(event: KeyboardEvent) {
    const [from, to] = run.range, step = (to - from) / 100;
    const at = { ArrowRight: time + step, ArrowUp: time + step, ArrowLeft: time - step, ArrowDown: time - step,
      PageUp: time + 10 * step, PageDown: time - 10 * step, Home: from, End: to }[event.key];
    if (at === undefined) return;
    event.preventDefault();
    run.seek(at);
  }
</script>

<DockPanel label="Results" {side} {movable} bind:collapsed bind:toolbarHeight options={[style, downloads]} step="range" {onclose}>
  <span class="sr-only" role="status">{from}</span>
  <div class="plot-bar" bind:offsetHeight={barHeight}>
    <div class="plot-signal">
      <Menu label="Plot signal" groups={[signals]}>
        {#snippet trigger(id, expanded)}
          <button type="button" class="c-select" aria-label={'Plot signal: ' + plotLabel} title={plotLabel}
            aria-haspopup="menu" aria-expanded={expanded} aria-controls={id} popovertarget={id}
            disabled={!signals.length} {@attach tutorial('voltages', 'angles')}>
            <span>{plotLabel}</span>
          </button>
        {/snippet}
      </Menu>
    </div>
    {#if from}<span class="earlier" title={from}>Earlier simulation</span>{/if}
    <MappingPopover icon="scale" label="Trace scales">
      {#snippet children(close)}
        <TraceScale {run} ends={colorEnds} onclose={close} />
        <div class="plot-actions" role="group" aria-label="Plot controls">
          <IconButton label="Follow live" icon="live" disabled={!run.busy || run.live} onclick={() => { close(); run.follow(); }} />
          <IconButton label="Fit plot" icon="fit" disabled={!plot} onclick={() => { close(); run.fit(); }} />
        </div>
      {/snippet}
    </MappingPopover>
    <MappingPopover icon="mapping" label="Trace mappings">
      <TraceMappings {run} />
    </MappingPopover>
  </div>
  <!-- Controls stay visible while the plot uses the remaining height. -->
  <div class="results-body" {@attach tutorial(run.busy ? 'run' : undefined, 'plot')}>
    {#key attempt}
      <ResultsPlot bind:this={plotView} {plot}
        pending={run.busy && !plot || run.openingResults || run.plotPending}
        opening={run.plotOpening} playhead={run.playhead}
        onretry={retryPlot} onseek={at => run.seek(at)} onviewport={viewport => run.viewport(viewport)}
        ondetail={next => detail = next} onaxis={axis => measured = axis} oncolors={range => colorDomain = range} />
    {/key}
  </div>
  <!-- The measured plot axis owns the rail; controls never shorten or offset its domain. -->
  <div class="timeline" bind:offsetHeight={timelineHeight}>
    <div class="scrubber" style:left={`${plot?.x || !measured ? 8 : measured.left}px`} style:right={`${plot?.x || !measured ? 8 : measured.right}px`}>
      <div class="scrubber__track" aria-hidden="true">
        <i class="scrubber__recorded" style:transform={`scaleX(${fraction(run.range[1])})`}></i>
        <i class="scrubber__played" style:transform={`scaleX(${fraction(time)})`}></i>
      </div>
      {#if deviating}<span class="scrubber__reference" aria-hidden="true" style:left={percent(measuredFrom)}></span>{/if}
      <div class="scrubber__marks" aria-hidden="true">
        {#each marks as event, index (index)}<span style:left={percent(event.time)} title={`${event.label} at ${event.time} s`}></span>{/each}
      </div>
      <input bind:this={scrubber} aria-label="Simulation time" aria-valuetext={`${seconds(time)} seconds`} type="range" step="any" disabled={!canSeek} onkeydown={stepTime} {@attach tutorial('seek')} oninput={event => {
        const input = event.currentTarget;
        const at = Math.max(run.range[0], Math.min(run.range[1], input.valueAsNumber));
        input.valueAsNumber = at;
        run.seek(at);
      }} />
    </div>
  </div>
  <div class="playback" bind:offsetHeight={playbackHeight}>
    <IconButton label={run.playing ? 'Pause' : 'Play'} icon={run.playing ? 'pause' : 'play'}
      disabled={!canPlay} onclick={() => run.play(!run.playing)} {@attach tutorial('play')} />
    <div class="playback-meta">
      <output class="time" aria-label="Current simulation time" aria-live="off"><span class="time-label">Time</span> {seconds(time)} <span class="time-duration">/ {seconds(run.timeline[1])}</span> <span>s</span></output>
      <output class="trace-detail" aria-label="Hovered series" aria-live="off" title={detail ? [detail.label, detail.value, detail.at].filter(Boolean).join(' / ') : undefined}><bdi>{detail?.label ?? ''}</bdi> <span>{detail?.value ?? ''}</span> <span>{detail?.at ?? ''}</span></output>
      <select class="speed" aria-label="Playback speed" bind:value={run.playhead.speed} disabled={!canPlay || run.following}>
        <button type="button"><selectedcontent></selectedcontent></button>
        {#each speeds as speed (speed)}<option value={speed}>{speed}×</option>{/each}
      </select>
    </div>
  </div>
</DockPanel>

<style>
  .plot-bar { display: flex; flex: none; align-items: center; gap: var(--spacing-2xs); padding: var(--spacing-xs) var(--spacing-xs) var(--spacing-2xs); }
  .plot-signal { flex: 1; min-width: 0; max-width: 16rem; margin-inline-end: auto; }
  .earlier { flex: none; padding-inline: var(--spacing-xs); font: var(--type-caption); color: var(--color-primary-text); white-space: nowrap; }
  .plot-actions { display: flex; justify-content: flex-end; gap: var(--spacing-xs); padding-top: var(--spacing-xs); border-top: 1px solid var(--color-divider); }

  .results-body { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden; }
  .results-body :global(.plot-canvas) { flex: 1; }
  select { width: auto; min-height: var(--control-height); border-color: transparent; background-color: transparent; padding-block: var(--spacing-2xs); }
  .time { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; contain: layout paint; white-space: nowrap; }
  .time span { color: var(--color-text-3); }
  .time-label { font: var(--type-caption); margin-right: var(--spacing-xs); }
  .speed { flex: none; text-align-last: right; }
  .timeline { position: relative; flex: none; height: 24px; }
  @media (max-width: 767px), (any-pointer: coarse) { .timeline { height: var(--spacing-touch-h); } }
  .playback { display: flex; align-items: center; flex: none; gap: var(--spacing-xs); padding: 0 var(--spacing-xs); border-top: 1px solid var(--color-divider); }
  .playback-meta { display: flex; flex: 1; min-width: 0; align-items: center; gap: var(--spacing-sm); }
  .time, .speed { flex: none; }
  .trace-detail { display: flex; align-items: baseline; gap: var(--spacing-compact); flex: 1; min-width: 0; overflow: hidden;
    font: var(--type-caption); font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--color-text-2); }
  .trace-detail bdi { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--color-text-1); }
  .trace-detail span { flex: none; }
  .scrubber { position: absolute; inset-block: 0; min-width: 0;
    --track: color-mix(in oklab, var(--color-primary-text) 30%, var(--color-divider)); }
  @container dock (max-width: 519px) { .time-label, .time-duration { display: none; } }
  .scrubber__track { position: absolute; inset-inline: 0; top: calc(50% - 2px); height: 4px; overflow: hidden; border-radius: 2px; background: var(--color-divider); forced-color-adjust: none; }
  /* Scaled, not resized: as time moves, the compositor moves them and nothing repaints. */
  .scrubber__track i { position: absolute; inset: 0; transform-origin: left; will-change: transform; }
  .scrubber__recorded { background: var(--track); }
  .scrubber__played { background: var(--color-primary-text); }
  /* Where deviations are measured from: a flag over the track, apart from the events' ticks. */
  .scrubber__reference { position: absolute; top: calc(50% - 10px); width: 9px; height: 7px; margin-left: -4.5px; background: var(--color-primary-text); clip-path: polygon(0 0, 100% 0, 50% 100%); pointer-events: none; forced-color-adjust: none; }
  .scrubber__marks { position: absolute; inset: 0; pointer-events: none; }
  .scrubber__marks span { position: absolute; top: calc(50% - 9px); width: 1px; height: 6px; background: var(--color-text-3); }
  /* The input reaches one thumb radius past each end, so the thumb's center lands on the axis's first and last times. */
  .scrubber input { appearance: none; -webkit-appearance: none; position: absolute; inset: 0 -6px; width: calc(100% + 12px); height: 100%; min-height: 0;
    margin: 0; padding: 0; border: 0; border-radius: 0; background: transparent; cursor: pointer; }
  .scrubber input:disabled { cursor: default; }
  .scrubber:has(input:disabled) :is(.scrubber__track, .scrubber__marks) { opacity: var(--opacity-disabled); }
  .scrubber input::-webkit-slider-runnable-track { height: 4px; background: transparent; }
  .scrubber input::-moz-range-track { height: 4px; background: transparent; }
  .scrubber input::-webkit-slider-thumb { -webkit-appearance: none; box-sizing: border-box; width: 12px; height: 12px; margin-top: -4px;
    border: 2px solid var(--color-primary-text); border-radius: 50%; background: var(--color-surface-1); }
  .scrubber input::-moz-range-thumb { box-sizing: border-box; width: 12px; height: 12px; border: 2px solid var(--color-primary-text); border-radius: 50%;
    background: var(--color-surface-1); }
  .scrubber input:focus-visible { outline: none; }
  /* The thumb takes the focus ring; a pseudo-element has no outline of its own. */
  .scrubber input:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 var(--focus-width) var(--color-focus); }
  .scrubber input:focus-visible::-moz-range-thumb { box-shadow: 0 0 0 var(--focus-width) var(--color-focus); }
  @media (forced-colors: active) {
    .scrubber__track { background: GrayText; }
    .scrubber__recorded { background: CanvasText; }
    .scrubber__played, .scrubber__reference { background: Highlight; }
    .scrubber__marks span { background: CanvasText; forced-color-adjust: none; }
    .scrubber input:focus-visible { outline: var(--focus-width) solid Highlight; outline-offset: -2px; }
  }

</style>
