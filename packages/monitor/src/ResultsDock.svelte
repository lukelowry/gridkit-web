<script lang="ts">
  import { referenced } from 'case';
  import type { ElementRef } from 'formats';
  import { speeds } from 'run';
  import type { TimeRange } from 'solver';
  import { tick, untrack, type ComponentProps, type Snippet } from 'svelte';
  import { mark, type Command, type MenuItem } from 'ui';
  import DockPanel from 'ui/DockPanel.svelte';
  import IconButton from 'ui/IconButton.svelte';
  import Menu from 'ui/Menu.svelte';
  import type { Monitor } from './monitor.svelte.js';
  import type { MonitorOptions, MonitorSettings } from './options.js';
  import ResultsPlot from './ResultsPlot.svelte';
  import { signalMenu, traceTitle } from './trace.js';
  import YAxis from './YAxis.svelte';

  let { monitor, runner, origin, downloads, ondiscard, collapsed = $bindable(false), controls = $bindable(0), side, movable, onmove, onclose, ...pointed }: {
    /** One with a run to show. */
    monitor: Monitor;
    /** What stops the run, while it can be. */
    runner?: Snippet | undefined;
    /** What the results came from, where a run now would start elsewhere; '' otherwise. */
    origin: string;
    /** What of the run can be saved. */
    downloads: readonly Command[];
    /** Removes the run and what it recorded. */
    ondiscard: () => void;
    /** How tall its controls are, without the plot. */
    controls?: number;
    selected: ElementRef | null; hovered: ElementRef | null;
  } & Pick<ComponentProps<typeof ResultsPlot>, 'onhover' | 'onselect' | 'onopen' | 'onmenu'>
    & Pick<ComponentProps<typeof DockPanel>, 'side' | 'movable' | 'collapsed' | 'onmove' | 'onclose'> = $props();
  const { options, trace, plot, quantities } = $derived(monitor), run = $derived(monitor.run!), { clock, recording } = $derived(run);

  const follows = { '': 'Fixed', trail: 'Trail', grow: 'Grow', page: 'Page', center: 'Center' } as const;
  /** A few common values and the one drawn with, as a site may set any. */
  const presets = (values: readonly number[], current: number) => [...new Set([...values, current])].sort((a, b) => a - b);
  // How the plot draws: each choice applies at once, over the site's defaults, until reset.
  const style = $derived.by<MenuItem[]>(() => {
    const { canGroup, grouped, canFillToZero } = monitor.display, automatic = options.display === 'auto';
    const set = (change: MonitorSettings) => () => monitor.configure(change);
    const toggle = (label: string, key: 'grid' | 'ahead'): Command => ({ label, checked: options[key], toggles: true, run: set({ [key]: !options[key] }) });
    const choose = <K extends 'interpolation' | 'groupBy'>(key: K, labels: Record<MonitorOptions[K], string>, disabled: boolean): Command[] =>
      (Object.entries(labels) as [MonitorOptions[K], string][]).map(([value, label]) => ({ label, checked: options[key] === value, disabled, run: set({ [key]: value }) }));
    return [
      { label: grouped ? 'Show individual lines' : 'Show range and mean', icon: 'scale', mark: grouped ? undefined : 'results:range',
        disabled: !canGroup, run: set({ display: grouped ? 'lines' : 'range' }) },
      { label: 'Automatic display', checked: automatic, toggles: true, disabled: !canGroup,
        run: set({ display: !automatic ? 'auto' : grouped ? 'range' : 'lines' }) },
      { label: 'Range grouping', disabled: !grouped, groups: [choose('groupBy', { all: 'All series', class: 'By class' }, !grouped)] },
      { label: 'Lines', groups: [
        [{ label: 'Fill to zero', checked: canFillToZero && options.fillToZero, toggles: true, disabled: !canFillToZero, run: set({ fillToZero: !options.fillToZero }) }],
        { label: 'Width', items: presets([1, 1.5, 2, 3], options.width).map(width => ({ label: `${width} px`, checked: options.width === width, run: set({ width }) })) },
        { label: 'Interpolation', items: choose('interpolation', { linear: 'Linear', stepBefore: 'Step before', stepAfter: 'Step after' }, !!trace.x) },
      ] },
      { label: 'Y axis', panel: yAxis, width: 280 },
      { label: 'Time range', icon: 'next', detail: follows[options.follow ?? ''], groups: [
        Object.entries(follows).map(([follow, label]) =>
          ({ label, checked: (options.follow ?? '') === follow, disabled: !!trace.x, run: set({ follow: (follow || null) as MonitorOptions['follow'] }) })),
        { label: 'Window', items: presets([5, 10, 20, 60], options.windowSeconds).map(windowSeconds =>
          ({ label: `${windowSeconds} s`, checked: options.windowSeconds === windowSeconds, disabled: !!trace.x || !options.follow, run: set({ windowSeconds }) })) },
        [toggle('Draw ahead of playhead', 'ahead')],
      ] },
      toggle('Grid lines', 'grid'),
      { label: 'Fit plot', icon: 'fit', disabled: !plot, run: () => monitor.fit() },
      { label: 'Follow live', icon: 'live', disabled: !run.busy || clock.following, run: () => clock.follow() },
      { label: 'Discard results', icon: 'remove', disabled: run.busy, run: ondiscard },
      { label: 'Reset plot settings', icon: 'undo', disabled: !monitor.reset, run: () => monitor.reset?.() },
    ];
  });

  const title = $derived(traceTitle(plot ?? trace, quantities));
  const signals = $derived(signalMenu(quantities, trace, y => monitor.select({ y })));
  const drawable = $derived(!recording.error && (!!plot || !recording.opening));
  const canPlay = $derived(run.recorded && drawable);
  // State can still read individual samples when the browser cannot open a plot recording.
  const canSeek = $derived(run.recorded && (drawable || !!run.values));

  const time = $derived(clock.time);
  let shown = $state.raw<TimeRange | null>(null);
  const domain = $derived(plot && !plot.x && shown ? shown : run.timeline);
  const fraction = (at: number) => Math.min(1, Math.max(0, (at - domain[0]) / Math.max(domain[1] - domain[0], Number.EPSILON)));
  const percent = (at: number) => `${fraction(at) * 100}%`;
  const seconds = (at: number) => at.toFixed(2);
  const events = $derived(run.events.filter(event => event.time >= domain[0] && event.time <= domain[1]));

  let attempt = $state(0);
  let plotView = $state<{ focus(): void }>();
  async function retryPlot() {
    attempt++;
    await tick();
    plotView?.focus();
  }
  let toolbarHeight = $state(0), barHeight = $state(0), playbackHeight = $state(0);
  // The bottom dock also has a border above its toolbar.
  $effect(() => { controls = toolbarHeight + barHeight + playbackHeight + 1; });

  let scrubber = $state<HTMLInputElement>();
  // Bounds before the value, together: a value outside earlier bounds was clamped to them, and would stay there.
  $effect(() => {
    if (!scrubber) return;
    scrubber.min = String(domain[0]); scrubber.max = String(domain[1]);
    untrack(() => { scrubber!.value = String(time); });
  });
  // Every frame while time moves, so it writes only the value.
  $effect(() => { if (scrubber) scrubber.value = String(time); });
  /** The rail spans what the plot draws, which may end at the playhead: keys step through everything recorded. */
  function stepTime(event: KeyboardEvent) {
    const [from, to] = clock.range, step = (to - from) / 100;
    const at = { ArrowRight: time + step, ArrowUp: time + step, ArrowLeft: time - step, ArrowDown: time - step,
      PageUp: time + 10 * step, PageDown: time - 10 * step, Home: from, End: to }[event.key];
    if (at === undefined) return;
    event.preventDefault();
    clock.seek(at);
  }
</script>

{#snippet yAxis()}<YAxis {monitor} />{/snippet}

<DockPanel label="Results" {side} {movable} bind:collapsed bind:toolbarHeight options={[style, downloads]} mark="results:options" {onmove} {onclose}>
  <span class="sr-only" role="status">{origin}</span>
  <div class="plot-bar" bind:offsetHeight={barHeight}>
    <div class="plot-signal">
      <Menu label="Plot signal" groups={[signals]}>
        {#snippet trigger(id, expanded)}
          <button type="button" class="c-select" aria-label={'Plot signal: ' + title} {title}
            aria-haspopup="menu" aria-expanded={expanded} aria-controls={id} popovertarget={id}
            disabled={!signals.length} {@attach mark('results:signal')}>
            <span>{title}</span>
          </button>
        {/snippet}
      </Menu>
    </div>
    {#if origin}<span class="earlier" title={origin}>Earlier simulation</span>{/if}
    <output class="time" aria-label="Current simulation time" aria-live="off">{seconds(time)} <span class="duration">/ {seconds(run.timeline[1])}</span> <span>s</span></output>
    {@render runner?.()}
  </div>
  <!-- Controls stay visible while the plot uses the remaining height. -->
  <div class="results-body" {@attach mark('results:plot', run.busy ? 'results:running' : undefined)}>
    {#key attempt}
      <ResultsPlot bind:this={plotView} {monitor} {...pointed} ontimerange={range => { shown = range; }} onretry={retryPlot} />
    {/key}
  </div>
  <div class="playback" bind:offsetHeight={playbackHeight}>
    <IconButton label={clock.playing ? 'Pause' : 'Play'} icon={clock.playing ? 'pause' : 'play'}
      disabled={!canPlay} onclick={() => { if (clock.playing) clock.pause(); else clock.play(); }} {@attach mark('results:play')} />
    <div class="scrubber">
      <div class="scrubber__track" aria-hidden="true">
        <i class="scrubber__recorded" style:transform={`scaleX(${fraction(clock.range[1])})`}></i>
        <i class="scrubber__played" style:transform={`scaleX(${fraction(time)})`}></i>
      </div>
      {#if referenced(trace.basis)}
        <span class="scrubber__reference" aria-hidden="true" style:left={percent(recording.reference ?? clock.range[0])}></span>
      {/if}
      <div class="scrubber__marks" aria-hidden="true">
        {#each events as event, index (index)}<span style:left={percent(event.time)} title={`${event.label} at ${event.time} s`}></span>{/each}
      </div>
      <input bind:this={scrubber} aria-label="Simulation time" aria-valuetext={`${seconds(time)} seconds`} type="range" step="any" disabled={!canSeek}
        onkeydown={stepTime} {@attach mark('results:seek')} oninput={event => {
          const input = event.currentTarget, at = Math.max(clock.range[0], Math.min(clock.range[1], input.valueAsNumber));
          input.valueAsNumber = at;
          clock.seek(at);
        }} />
    </div>
    <select class="speed" aria-label="Playback speed" bind:value={clock.speed} disabled={!canPlay || clock.following}>
      <button type="button"><selectedcontent></selectedcontent></button>
      {#each speeds as speed (speed)}<option value={speed}>{speed}×</option>{/each}
    </select>
  </div>
</DockPanel>

<style>
  .plot-bar { display: flex; flex: none; align-items: center; gap: var(--spacing-sm);
    padding: var(--spacing-xs) var(--spacing-md) var(--spacing-2xs) var(--spacing-xs); }
  .plot-bar:has(> :global(button)) { padding-inline-end: var(--spacing-xs); }
  .plot-signal { flex: 1; min-width: 0; max-width: 16rem; margin-inline-end: auto; }
  .earlier { flex: none; font: var(--type-caption); color: var(--color-primary-text); white-space: nowrap; }

  .results-body { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden; }
  .results-body :global(.plot-canvas) { flex: 1; }
  .time { flex: none; min-inline-size: 7ch; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; contain: layout paint; }
  .time span { color: var(--color-text-3); }
  @container dock (max-width: 519px) { .duration { display: none; } }

  .playback { display: flex; flex: none; align-items: center; gap: var(--spacing-md); padding-inline: var(--spacing-xs); border-top: 1px solid var(--color-divider); }
  .speed { flex: none; width: calc(5ch + 2.5rem); text-align-last: right; font-variant-numeric: tabular-nums;
    border-color: transparent; background-color: transparent; padding-block: var(--spacing-2xs); }
  .scrubber { position: relative; flex: 1; align-self: stretch; min-width: 0;
    --track: color-mix(in oklab, var(--color-primary-text) 30%, var(--color-divider)); }
  .scrubber__track { position: absolute; inset-inline: 0; top: calc(50% - 2px); height: 4px; overflow: hidden; border-radius: 2px; background: var(--color-divider); forced-color-adjust: none; }
  /* Scaled, not resized: as time moves, the compositor moves them and nothing repaints. */
  .scrubber__track i { position: absolute; inset: 0; transform-origin: left; will-change: transform; }
  .scrubber__recorded { background: var(--track); }
  .scrubber__played { background: var(--color-primary-text); }
  /* Where deviations are measured from: a flag over the track, apart from the events' ticks. */
  .scrubber__reference { position: absolute; top: calc(50% - 10px); width: 9px; height: 7px; margin-left: -4.5px; background: var(--color-primary-text); clip-path: polygon(0 0, 100% 0, 50% 100%); pointer-events: none; forced-color-adjust: none; }
  .scrubber__marks { position: absolute; inset: 0; pointer-events: none; }
  .scrubber__marks span { position: absolute; top: calc(50% - 9px); width: 1px; height: 6px; background: var(--color-text-3); }
  /* The input reaches one thumb radius past each end, so the thumb's center lands on both ends of the track. */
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
