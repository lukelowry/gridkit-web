<script lang="ts">
  import { tick, untrack } from 'svelte';
  import {
    errorMeasures, measureUnit, referenced, signalLabel, speeds, traceColorSource, type Command, type MenuGroups, type MenuItem, type MonitorOptions, type PlotAxis,
    type Preferences,
  } from 'workspace';
  import type { TimeRange } from 'solver';
  import { getSession, getWorkspace } from '../context.js';
  import { SvelteMap } from 'svelte/reactivity';
  import Validation from './Validation.svelte';
  import SolverStatus from '../study/SolverStatus.svelte';
  import ResultsPlot from './ResultsPlot.svelte';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import OptionsMenu from '../ui/OptionsMenu.svelte';
  import MappingPopover from '../network/mappings/MappingPopover.svelte';
  import Menu from '../ui/Menu.svelte';
  import TraceMappings from './TraceMappings.svelte';
  import TraceScale from './TraceScale.svelte';
  import LoadingBar from '../ui/LoadingBar.svelte';

  type Side = Preferences['resultsDock'];
  let { side, collapsed = $bindable(false), ondock, onclose }: {
    collapsed?: boolean;
    /** Where in the workspace the results lie. */
    side: Side;
    /** Moves the results to the other side; without it, they stay where they are. */
    ondock?: ((side: Side) => void) | undefined;
    /** Closes the results, discarding them. */
    onclose: () => void;
  } = $props();
  const workspace = getWorkspace(), { preferences } = workspace, session = getSession(), { simulation } = session;
  // The results show while a run does.
  const shown = $derived(simulation.shown), latest = $derived(simulation.busy ? simulation.latest! : simulation.run!);
  /** Where the results shown ran from, while a run would now start elsewhere. */
  const source = $derived(session.runSource);
  const monitor = $derived(session.monitor);
  const run = $derived(shown ?? latest);
  const previous = $derived(run !== latest);
  const compute = $derived<Command[]>(run.hasFrequencyInput && run.derivation !== 'ready' && !previous ? [{
    label: 'Compute derived signals', icon: 'solver', busy: run.derivation === 'deriving', disabled: run.busy || run.derivation === 'deriving',
    description: run.busy ? 'Available when the run ends' : undefined, run: () => { void run.computeDerivedSignals(); },
  }] : []);
  const menu = $derived.by<MenuGroups>(() => {
    const layout: Command[] = [];
    if (ondock) {
      const right = side === 'bottom', move = ondock;
      layout.push({ label: right ? 'Dock right' : 'Dock bottom', icon: right ? 'dock-right' : 'dock-bottom',
        run: () => move(right ? 'right' : 'bottom') });
    }
    if (side === 'bottom') layout.push({ label: collapsed ? 'Expand monitor' : 'Collapse monitor', icon: collapsed ? 'up' : 'chevron',
      run: () => { collapsed = !collapsed; } });
    return [layout, mode === 'validation' ? [] : style, compute, [{ label: 'Close monitor', icon: 'close', description: 'Discard results', run: onclose }]];
  });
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
      { label: grouped ? 'Show individual lines' : 'Show range and mean', icon: 'scale',
        disabled: previous || !canGroup, run: () => set({ display: grouped ? 'lines' : 'range' }) },
      { label: 'Trace', icon: 'theme', groups: [
        [{ label: 'Automatic display', checked: automatic, toggles: true, disabled: previous || !canGroup,
          run: () => set({ display: automatic ? mode : 'auto' }) },
        { label: 'Fill to zero', checked: canFillToZero && monitor.fillToZero, toggles: true,
          disabled: previous || !canFillToZero, run: () => set({ fillToZero: !monitor.fillToZero }) }],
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
      { label: 'Reset monitor settings', icon: 'undo', disabled: !preferences.plot, run: () => preferences.setPlot(undefined) },
    ];
  });
  const origin = $derived(source && [source.solver, source.state].filter(Boolean).join(', '));
  const from = $derived(origin ? `Results from ${origin}${source?.settings ? ' with earlier solver settings' : ''}.` : '');
  const preparing = $derived(shown !== latest && (latest.busy || latest.recorded && !latest.failed && !latest.cancelled));
  const comparison = $derived(run.comparison), mode = $derived(comparison.mode);
  const modes = { values: 'Values', error: 'Error', validation: 'Validation' };
  const views = $derived.by<MenuGroups>(() => {
    const settings: MenuItem[] = mode === 'validation' ? [] : [{
      label: 'Reference', icon: 'reference', detail: run.reference.solver.name,
      description: 'Used for comparisons, Network and State',
      groups: [run.executions.map(e => ({ label: e.solver.name, checked: e === run.reference, disabled: !e.recorded,
        run: () => comparison.configure({ reference: e }) }))],
    }];
    if (mode === 'error') settings.push({
      label: 'Error measure', icon: 'delta', detail: errorMeasures[comparison.measure].menu,
      groups: [Object.entries(errorMeasures).map(([measure, { menu: label }]) => ({ label, checked: comparison.measure === measure,
        run: () => comparison.configure({ measure: measure as keyof typeof errorMeasures }) }))],
    });
    if (mode !== 'values' && comparison.angles) settings.push({
      label: 'Angle origin', detail: comparison.anchor ? 'Bus ' + comparison.anchor : 'As recorded',
      groups: [[{ label: 'As recorded', checked: !comparison.anchor, run: () => comparison.configure({ anchor: null }) },
        ...run.reference.angles.map(({ element, label }) => ({ label: 'Bus ' + label, checked: comparison.anchor === element.id,
          run: () => comparison.configure({ anchor: element.id }) }))]],
    });
    return [Object.entries(modes).map(([value, label]) => ({
      label, checked: mode === value, disabled: !comparison.quantity && value !== 'values',
      run: () => comparison.configure({ mode: value as keyof typeof modes }),
    })), settings];
  });
  const executions = $derived(mode === 'error' ? comparison.peers : run.executions);
  function caption(solver: string) {
    if (mode === 'values') return solver;
    const reference = run.reference.solver.name, difference = solver + ' − ' + reference;
    if (comparison.measure === 'signed') return difference;
    if (comparison.measure === 'margin') return 'Tolerance margin (' + difference + ')';
    return '|' + difference + '|' + (comparison.measure === 'relative' ? ' / |' + reference + '| (%)' : '');
  }
  const plot = $derived(run.displayedPlot);
  const time = $derived(run.playhead.time);
  function plotTitle({ x, y }: typeof run.trace.axes, basis: typeof run.trace.basis, compact = false) {
    const vertical = y ? signalLabel(y.output, measureUnit(y.unit, basis), compact) : 'Time';
    return x ? vertical + ' vs ' + signalLabel(x.output, x.unit, compact) : y ? vertical : 'Results';
  }
  const requested = $derived(plotTitle(run.trace.axes, run.trace.basis));
  const title = $derived(mode === 'values' ? (plot ? plotTitle(plot, plot.basis) : requested) :
    signalLabel(run.trace.axes.y!.output, mode === 'error' && run.comparison.measure === 'relative' ? '%' : run.trace.axes.y!.unit));
  const compactTitle = $derived(mode !== 'values' ? title : plot ? plotTitle(plot, plot.basis, true) : plotTitle(run.trace.axes, run.trace.basis, true));
  const signals = $derived([...run.trace.choices('timeSeries'), compute]);
  const viewerReady = $derived(!run.openingError && !run.openingResults);
  const canPlay = $derived(!previous && run.recorded && viewerReady);
  // State can still read individual samples when the browser cannot open a plot recording.
  const canSeek = $derived(!previous && run.recorded && (viewerReady || !!run.values));
  type Detail = { label: string; value: string; at: string };
  const details = new SvelteMap<string, Detail>();
  const detail = $derived(details.values().next().value);
  const axes = new SvelteMap<string, PlotAxis>();
  const margins = $derived({
    left: Math.max(0, ...Array.from(axes.values(), a => a.left)),
    right: Math.max(0, ...Array.from(axes.values(), a => a.right)),
  });
  // Let LatKit measure each recording, then apply the union to every view. New samples remeasure automatic scales.
  const colorSource = $derived(plot ? traceColorSource(monitor.colorBy, plot.x, plot.y, plot.color, plot.basis) : null);
  const colors = $derived.by(() => {
    if (!colorSource || colorSource.time || monitor.colorScales?.[colorSource.key]?.range) return null;
    if (run.multiple) for (const source of mode === 'error' ? comparison.rows : executions) void source.plot?.through;
    return new SvelteMap<string, [number, number]>();
  });
  const colorEnds = $derived<[number, number] | null>(colorSource?.time ? [...run.timeline] : colors?.size ? [
    Math.min(...Array.from(colors.values(), ends => ends[0])), Math.max(...Array.from(colors.values(), ends => ends[1])),
  ] : null);
  const colorRange = $derived(colors && colors.size > 1 && colors.size === plot?.subplots.length ? colorEnds : null);
  function report<T>(bySolver: Map<string, T>, solver: string, value: T | null) {
    if (value) bySolver.set(solver, value);
    else bySolver.delete(solver);
  }
  let measured = $state.raw<PlotAxis | null>(null);
  function reportAxis(solver: string, axis: PlotAxis | null) {
    report(axes, solver, axis);
    if (axis) measured = axis;
  }
  const domain = $derived<TimeRange>(plot && !plot.x && measured ? [measured.from, measured.to] : run.timeline);
  const span = $derived(Math.max(domain[1] - domain[0], Number.EPSILON));
  const fraction = (at: number) => Math.min(1, Math.max(0, (at - domain[0]) / span));
  const percent = (at: number) => `${fraction(at) * 100}%`;
  const marks = $derived(run.events.filter(event => event.time >= domain[0] && event.time <= domain[1]));
  const seconds = (at: number) => at.toFixed(2);
  const deviating = $derived(mode === 'values' && referenced(run.trace.basis));
  const measuredFrom = $derived(run.trace.reference ?? run.range[0]);
  const attempts = new SvelteMap<string, number>();
  let plotViews: { focus(): void }[] = [];
  async function retryPlot(solver: string, index: number) {
    attempts.set(solver, (attempts.get(solver) ?? 0) + 1);
    await tick();
    plotViews[index]?.focus();
  }
  let scrubber = $state<HTMLInputElement>();
  // Bounds before the value, together: a value outside earlier bounds was clamped to them, and would stay there.
  $effect(() => {
    if (!scrubber) return;
    scrubber.min = String(domain[0]); scrubber.max = String(domain[1]);
    untrack(() => { scrubber!.value = String(run.playhead.time); });
  });
  // Every frame while time moves, so it writes only the value.
  $effect(() => { if (scrubber) scrubber.value = String(time); });
</script>

{#snippet picker(label: string, value: string, compact: string, groups: MenuGroups, disabled: boolean)}
  <div class="signal-picker">
    <Menu {label} {groups}>
      {#snippet trigger(id, expanded)}
        <h2><button type="button" aria-label={label + ': ' + value} title={value} aria-haspopup="menu" aria-expanded={expanded}
          aria-controls={id} popovertarget={id} {disabled}>
          <span>{value}</span>{#if value !== compact}<span class="compact-title">{compact}</span>{/if}<Icon name="chevron" />
        </button></h2>
      {/snippet}
    </Menu>
  </div>
{/snippet}

<section class={['results-dock', side]} aria-label="Simulation">
  <div class="results-toolbar">
    <button type="button" class="c-icon-btn results-pin" aria-label="Pin results panel" aria-pressed={preferences.value.resultsPinned}
      title={preferences.value.resultsPinned ? 'Unpin results panel' : 'Pin results panel'}
      onclick={() => preferences.set('resultsPinned', !preferences.value.resultsPinned)}><Icon name="pin" /></button>
    {@render picker('Plot signal', title, compactTitle, signals, previous || !run.quantities.length)}
    {#if run.multiple}
      {@render picker('Results view', modes[mode], modes[mode], views, previous)}
    {/if}
    <div class="results-panel-actions">
      <span class="run-source" role="status" title={from || undefined}>{#if source}<Icon name={source.solver ? 'solver' : 'state'} /><span class="run-source-name" aria-hidden="true">{origin}</span>{#if source.settings && !source.solver}<Icon name="solver" />{/if}<span class="sr-only">{from}</span>{/if}</span>
      {#if mode === 'values'}
        <MappingPopover kind="Scales" label="Trace scales">
          {#snippet children(close)}
            <TraceScale {run} {previous} ends={colorEnds} onclose={close} />
            <div class="plot-actions" role="group" aria-label="Plot controls">
              <IconButton label="Follow live" icon="play" disabled={!run.busy || run.live} onclick={() => { close(); run.follow(); }} />
              <IconButton label="Fit plot" icon="fit" disabled={!plot} onclick={() => { close(); run.fit(); }} />
            </div>
          {/snippet}
        </MappingPopover>
        <MappingPopover kind="Mappings" label="Trace mappings">
          <TraceMappings {run} {previous} />
        </MappingPopover>
      {:else if mode === 'error'}
        <IconButton label="Fit plot" icon="fit" disabled={!plot} onclick={() => run.fit()} />
      {:else}
        <IconButton label="Download report" icon="download" disabled={previous || comparison.results.some(r => r.verdict === 'Pending')} onclick={() => workspace.download({
          file: 'validation.json', write: JSON.stringify(comparison.report(), null, 2),
        }, 'Validation report')} />
      {/if}
      <OptionsMenu label="Monitor options" groups={menu} />
    </div>
  </div>
  <div class="results-content" hidden={collapsed && side === 'bottom'}>
    <!-- Controls stay visible while the plot uses the remaining height. -->
    <div class="results-body">
      <LoadingBar busy={!previous && run.derivation === 'deriving'} label="Computing frequencies" />
      {#if latest.openingError}
        <div class="results-recovery">
          <p role="status">{!latest.busy && !latest.failed && !latest.cancelled ? 'Simulation completed. ' : ''}Could not open {previous ? 'the new run’s results' : 'the results'}. {latest.openingError}</p>
          <button type="button" onclick={() => latest.retryOpening()}>Retry opening results</button>
        </div>
      {/if}
      {#if mode === 'validation'}
        <Validation {run} />
      {:else}
        <div class={['plots', { multiple: executions.length > 1 }]}>
          {#each executions as execution, i (execution.solver.address)}
            {@const solver = execution.solver.address}
            {@const subplot = plot?.subplots.find(p => p.solver === solver)}
            {@const name = run.multiple ? caption(execution.solver.name) : ''}
            <div class="subplot">
              {#if name}
                <div class="plot-label">
                  {#if execution === run.reference}<span title="Reference"><Icon name="reference" /></span>{/if}
                  <bdi>{name}</bdi>
                  {#if previous}
                    Previous run
                  {:else if execution.recorded && !execution.covered}
                    Outside recorded time
                  {:else if execution.status.state !== 'completed' || execution.error}
                    <SolverStatus {execution} />
                  {/if}
                  {#if execution.busy}
                    <IconButton icon="stop" label={'Stop ' + execution.solver.name} onclick={() => execution.cancel()} />
                  {/if}
                  {#if execution.openingError && !latest.openingError}
                    <IconButton icon="undo" label={'Retry opening ' + execution.solver.name} onclick={execution.retryOpening} />
                  {/if}
                </div>
              {/if}
              {#if plot && subplot}
                {#key attempts.get(solver)}
                  <ResultsPlot bind:this={plotViews[i]} {plot} {subplot} {name} {margins}
                    pending={mode === 'values' && run.plotPending && !previous ? requested : null}
                    opening={mode === 'values' ? run.plotOpening : plot.camera} playhead={run.playhead}
                    onretry={() => retryPlot(solver, i)} onseek={at => run.seek(at)}
                    onviewport={viewport => run.viewport(viewport, subplot.source)}
                    ondetail={next => report(details, solver, next)} onaxis={axis => reportAxis(solver, axis)}
                    {colors} {colorRange} />
                {/key}
              {:else if mode === 'error'}
                {@const result = comparison.results.find(r => r.candidate === execution)}
                <p class="results-empty" role="status">{result?.error || (result?.verdict === 'Pending' ? 'Waiting for comparable results…' : 'No comparable data.')}</p>
              {:else if !latest.openingError}
                <p class="results-empty" role="status">{execution.openingError || execution.error ||
                  (preparing || execution.opening || execution.busy || execution.plot && !execution.plot.ready
                    ? 'Preparing results…' : execution.recorded ? 'Signal unavailable.' : 'No simulation results.')}</p>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>
    {#if mode !== 'validation'}
      <!-- The measured plot axis owns the rail; controls never shorten or offset its domain. -->
      <div class="timeline">
        <div class="scrubber" style:left={`${plot?.x || !axes.size ? 8 : margins.left}px`} style:right={`${plot?.x || !axes.size ? 8 : margins.right}px`}>
          <div class="scrubber__track" aria-hidden="true">
            <i class="scrubber__recorded" style:transform={`scaleX(${fraction(run.range[1])})`}></i>
            <i class="scrubber__played" style:transform={`scaleX(${fraction(time)})`}></i>
          </div>
          {#if deviating}<span class="scrubber__reference" aria-hidden="true" style:left={percent(measuredFrom)}></span>{/if}
          <div class="scrubber__marks" aria-hidden="true">
            {#each marks as event, index (index)}<span style:left={percent(event.time)} title={`${event.label} at ${event.time} s`}></span>{/each}
          </div>
          <input bind:this={scrubber} aria-label="Simulation time" aria-valuetext={`${seconds(time)} seconds`} type="range" step="any" disabled={!canSeek} oninput={event => {
            const input = event.currentTarget;
            const at = Math.max(run.range[0], Math.min(run.range[1], input.valueAsNumber));
            input.valueAsNumber = at;
            run.seek(at);
          }} />
        </div>
      </div>
      <div class="playback">
        <IconButton label={run.playing ? 'Pause' : 'Play'} icon={run.playing ? 'pause' : 'play'}
          disabled={!canPlay} onclick={() => run.play(!run.playing)} />
        <div class="playback-meta">
          <output class="time" aria-label="Current simulation time" aria-live="off"><span class="time-label">Time</span> {seconds(time)} <span class="time-duration">/ {seconds(run.timeline[1])}</span> <span>s</span></output>
          {#if previous}
            <span class="trace-detail" role="status">{preparing ? 'Preparing results. Showing previous run.' : 'Showing previous run.'}</span>
          {:else if run.derivation === 'deriving' || run.trace.awaitingFrequency && run.busy}
            <span class="trace-detail" role="status">{run.busy ? 'Waiting for frequencies' : 'Computing frequencies'}</span>
          {:else}
            <output class="trace-detail" aria-label="Hovered series" aria-live="off" title={detail ? [detail.label, detail.value, detail.at].filter(Boolean).join(' / ') : undefined}><bdi>{detail?.label ?? ''}</bdi> <span>{detail?.value ?? ''}</span> <span>{detail?.at ?? ''}</span></output>
          {/if}
          <select class="speed" aria-label="Playback speed" bind:value={run.playhead.speed} disabled={!canPlay || run.following}>
            <button type="button"><selectedcontent></selectedcontent></button>
            {#each speeds as speed (speed)}<option value={speed}>{speed}×</option>{/each}
          </select>
        </div>
      </div>
    {/if}
  </div>
</section>

<style>
  .results-dock { display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%;
    container: results / inline-size; border-top: 1px solid var(--color-border); background: var(--color-surface-1); font: var(--type-compact); }
  .results-dock.right { border-top: 0; border-left: 1px solid var(--color-border); }
  .results-toolbar { display: flex; align-items: center; flex: none; gap: var(--spacing-xs); padding: var(--spacing-2xs) var(--spacing-xs); }
  .signal-picker, .signal-picker h2 { min-width: 0; }
  .signal-picker + .signal-picker { flex: none; }
  .signal-picker button { display: flex; align-items: center; gap: var(--spacing-xs); max-width: 100%; padding-inline: var(--spacing-xs); font: var(--type-title); }
  .signal-picker button span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .signal-picker button :global(svg) { flex: none; width: var(--option-icon-size); color: var(--color-text-3); }
  .compact-title { display: none; }
  @container results (max-width: 26rem) {
    .results-toolbar { gap: var(--spacing-2xs); }
    .signal-picker button { padding-inline: 0; font: var(--type-label); }
  }
  @container results (max-width: 24rem) {
    .signal-picker button span:has(+ .compact-title) { display: none; }
    .compact-title { display: inline; }
  }
  .results-pin[aria-pressed="true"] :global(svg) { fill: currentColor; }
  /* At the side the results reach the top: their toolbar stands as tall as the header beside it, one line beneath both. */
  .right .results-toolbar { min-block-size: calc(var(--spacing-touch-h) + 2 * var(--spacing-xs)); }
  .right .results-content { border-top-color: var(--color-border); }
  .results-panel-actions { display: flex; align-items: center; flex: none; gap: var(--spacing-2xs); margin-inline-start: auto; }
  /* Where the results shown ran from, its words in its tooltip. */
  .run-source { display: inline-flex; align-items: center; gap: var(--spacing-2xs); max-width: 12rem; margin-inline-end: var(--spacing-xs);
    color: var(--color-text-2); font: var(--type-caption); }
  .run-source:empty { display: none; }
  .run-source :global(svg) { flex: none; }
  .run-source-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  @container results (max-width: 32rem) { .run-source-name { display: none; } }
  .plot-actions { display: flex; justify-content: flex-end; gap: var(--spacing-xs); padding-top: var(--spacing-xs); border-top: 1px solid var(--color-divider); }
  .results-content { display: flex; flex: 1; flex-direction: column; min-height: 0; overflow: hidden; border-top: 1px solid var(--color-divider); }
  .results-body { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden; }
  .plots, .subplot { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .plots { overflow: auto; }
  .multiple .subplot { min-height: 6rem; }
  .subplot + .subplot { border-top: 1px solid var(--color-divider); }
  .plot-label { display: flex; align-items: center; flex: none; gap: var(--spacing-xs); padding-inline: var(--spacing-sm);
    min-height: 1.5rem; font: var(--type-caption); color: var(--color-text-2); font-variant-numeric: tabular-nums; }
  .plot-label bdi { font: var(--type-label); color: var(--color-text-1); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .plot-label span { display: inline-flex; }
  .results-body :global(.plot-canvas) { flex: 1; }
  select { width: auto; min-height: var(--control-height); border-color: transparent; background-color: transparent; padding-block: var(--spacing-2xs); }
  .time { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; contain: layout paint; white-space: nowrap; }
  .time span { color: var(--color-text-3); }
  .time-label { font: var(--type-caption); margin-right: var(--spacing-xs); }
  .speed { flex: none; text-align-last: right; }
  .results-empty { margin: 0; min-height: 0; flex: 1; display: grid; place-items: center; overflow: auto; overflow-wrap: anywhere;
    text-align: center; padding: var(--spacing-xs) var(--spacing-md); color: var(--color-text-2); }
  .results-recovery { overflow: auto; padding: var(--spacing-sm) var(--spacing-md); background: var(--color-error-surface); color: var(--color-error); }
  .results-recovery p { margin: 0 0 var(--spacing-xs); overflow-wrap: anywhere; }
  .results-recovery button { border-color: currentColor; }
  .timeline { position: relative; flex: none; height: 24px; }
  .playback { display: flex; align-items: center; flex: none; gap: var(--spacing-xs); padding: 0 var(--spacing-xs); border-top: 1px solid var(--color-divider); }
  .playback-meta { display: flex; flex: 1; min-width: 0; align-items: center; gap: var(--spacing-sm); }
  .time, .speed { flex: none; }
  .trace-detail { display: flex; align-items: baseline; gap: var(--spacing-compact); flex: 1; min-width: 0; overflow: hidden;
    font: var(--type-caption); font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--color-text-2); }
  .trace-detail[role="status"] { display: block; text-overflow: ellipsis; }
  .trace-detail bdi { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--color-text-1); }
  .trace-detail span { flex: none; }
  .scrubber { position: absolute; min-width: 0; height: 24px;
    --track: color-mix(in oklab, var(--color-primary-text) 30%, var(--color-divider)); }
  @container results (max-width: 519px) { .time-label, .time-duration { display: none; } }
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
