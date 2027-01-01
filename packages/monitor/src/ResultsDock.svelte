<script lang="ts">
  import { referenced } from 'case';
  import type { ElementRef } from 'formats';
  import { isStep, speeds } from 'run';
  import type { TimeRange } from 'solver';
  import { tick, untrack, type ComponentProps } from 'svelte';
  import { mark, type Command, type MenuGroups, type MenuItem } from 'ui';
  import { monitoredNext } from 'mapping';
  import DockPanel from 'ui/DockPanel.svelte';
  import Icon from 'ui/Icon.svelte';
  import IconButton from 'ui/IconButton.svelte';
  import Tip from 'ui/Tip.svelte';
  import type { Monitor } from './monitor.svelte.js';
  import type { MonitorOptions, MonitorSettings } from './options.js';
  import ResultsPlot from './ResultsPlot.svelte';
  import ResultsRail from './ResultsRail.svelte';
  import RunSummary from './RunSummary.svelte';
  import { eventText } from './summary.js';

  let { monitor, onstop, origin, downloads, ondiscard, controls = $bindable(0), side, movable, onmove, onclose, ...pointed }: {
    /** One with a run to show. */
    monitor: Monitor;
    /** Stops the run, while it can be. */
    onstop: (() => void) | undefined;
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
    & Pick<ComponentProps<typeof DockPanel>, 'side' | 'movable' | 'onmove' | 'onclose'> = $props();
  const { options, trace, plot } = $derived(monitor), run = $derived(monitor.run!), { clock, recording } = $derived(run);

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
      { label: 'Range grouping', icon: 'partition', disabled: !grouped, groups: [choose('groupBy', { all: 'All series', class: 'By class' }, !grouped)] },
      { label: 'Lines', icon: 'plot', groups: [
        [{ label: 'Fill to zero', checked: canFillToZero && options.fillToZero, toggles: true, disabled: !canFillToZero, run: set({ fillToZero: !options.fillToZero }) }],
        { label: 'Width', items: presets([1, 1.5, 2, 3], options.width).map(width => ({ label: `${width} px`, checked: options.width === width, run: set({ width }) })) },
        // A value of IDA's steps holds from where each starts.
        { label: 'Interpolation', items: choose('interpolation', { linear: 'Linear', stepBefore: 'Step before', stepAfter: 'Step after' }, !!trace.x || !!trace.y && isStep(trace.y)) },
      ] },
      { label: 'Time range', icon: 'range', detail: follows[options.follow ?? ''], groups: [
        Object.entries(follows).map(([follow, label]) =>
          ({ label, checked: (options.follow ?? '') === follow, disabled: !!trace.x, run: set({ follow: (follow || null) as MonitorOptions['follow'] }) })),
        { label: 'Window', items: presets([5, 10, 20, 60], options.windowSeconds).map(windowSeconds =>
          ({ label: `${windowSeconds} s`, checked: options.windowSeconds === windowSeconds, disabled: !!trace.x || !options.follow, run: set({ windowSeconds }) })) },
        [toggle('Draw ahead of playhead', 'ahead')],
      ] },
      toggle('Grid lines', 'grid'),
      { label: 'Fit plot', icon: 'fit', disabled: !plot, run: () => monitor.fit() },
      { label: 'Follow live', icon: 'live', disabled: !run.busy || clock.following, run: () => clock.follow() },
      { label: 'Reset plot settings', icon: 'undo', disabled: !monitor.reset, run: () => monitor.reset?.() },
    ];
  });

  const plotted = $derived(monitor.view === 'plot');

  /** What is chosen along the axes that the run did not record. */
  const missing = $derived([trace.y, trace.x].flatMap(output => output && monitor.later(output) ? [output.output] : []));
  const drawable = $derived(!recording.error && (!!plot || !recording.opening));
  const canPlay = $derived(run.recorded && drawable);
  // State can still read individual samples when the browser cannot open a plot recording.
  const canSeek = $derived(run.recorded && (drawable || !!run.values));

  const speed = $derived<MenuItem>({ label: 'Playback speed', icon: 'timer', detail: clock.speed + '×', disabled: !canPlay || clock.following,
    groups: [speeds.map(speed => ({ label: speed + '×', checked: clock.speed === speed, run: () => { clock.speed = speed; } }))] });
  const menu = $derived<MenuGroups>([plotted ? [speed, ...style] : [], downloads, [{ label: 'Discard results', icon: 'remove', disabled: run.busy, run: ondiscard }]]);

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
  let toolbarHeight = $state(0), playbackHeight = $state(0);
  $effect(() => { controls = toolbarHeight + playbackHeight; });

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

<DockPanel label="Results" {side} {movable} bind:toolbarHeight options={menu} mark="results:options" {onmove} {onclose}>
  {#snippet rail()}
    <ResultsRail {monitor} />
    {#if origin}<span class="earlier"><Tip text={origin}><Icon name="info" /></Tip></span>{/if}
  {/snippet}
  {#if !plotted}<RunSummary {run} />{/if}
  <!-- Controls stay visible while the plot uses the remaining height. It stays mounted, with its view, under a summary, which has no time to play. -->
  <div class="results-body" hidden={!plotted} {@attach mark('results:plot', run.busy ? 'results:running' : undefined)}>
    {#key attempt}
      <ResultsPlot bind:this={plotView} {monitor} {...pointed} ontimerange={range => { shown = range; }} onretry={retryPlot} />
    {/key}
    {#if missing.length}<p class="c-empty">{monitoredNext(missing)}</p>{/if}
  </div>
  {#if plotted}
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
        <input bind:this={scrubber} aria-label="Simulation time" aria-valuetext={`${seconds(time)} seconds`} type="range" step="any" disabled={!canSeek}
          onkeydown={stepTime} {@attach mark('results:seek')} oninput={event => {
            const input = event.currentTarget, at = Math.max(clock.range[0], Math.min(clock.range[1], input.valueAsNumber));
            input.valueAsNumber = at;
            clock.seek(at);
          }} />
        <!-- Each says what happened and goes to when it did. Keys reach any time through the slider. -->
        {#each events as event, index (index)}
          <button type="button" class="scrubber__event" tabindex="-1" aria-label={eventText(event)} title={eventText(event)} disabled={!canSeek}
            style:left={percent(event.time)} onclick={() => clock.seek(event.time)}></button>
        {/each}
      </div>
      <output class="time" aria-label="Current simulation time" aria-live="off"><span class="now" style:min-inline-size="{seconds(run.timeline[1]).length}ch">{seconds(time)}</span>
        <span class="duration">/ {seconds(run.timeline[1])}</span> <span>s</span></output>
      {#if onstop}<IconButton label="Stop simulation" icon="stop" onclick={onstop} />{/if}
    </div>
  {/if}
  <span class="sr-only" role="status">{origin}</span>
</DockPanel>

<style>
  /* At the foot of the rail, as the results in either view are. */
  .earlier { display: grid; flex: none; place-items: center; block-size: var(--control-height); margin-block-start: auto; color: var(--color-primary-text); }

  .results-body { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden;
    /* Its axis titles start where the tabs do, with the plot's own padding. */
    padding: var(--spacing-xs) 0 0 calc(var(--spacing-md) - 2px); }
  .results-body :global(.plot-canvas) { flex: 1; }
  .c-empty { position: absolute; inset: 0; margin: auto; block-size: fit-content; text-align: center; pointer-events: none; }

  .playback { display: flex; flex: none; align-items: center; gap: var(--spacing-md); padding: var(--spacing-2xs) var(--spacing-xs) var(--spacing-xs); }
  .time { flex: none; color: var(--color-text-3); font-variant-numeric: tabular-nums; white-space: nowrap; contain: layout paint; }
  /* As wide as it gets, so the rail beside it keeps its length. */
  .now { display: inline-block; color: var(--color-text-1); text-align: end; }
  @container dock (max-width: 32rem) { .duration { display: none; } }
  .scrubber { position: relative; flex: 1; align-self: stretch; min-width: 0;
    --track: color-mix(in oklab, var(--color-primary-text) 30%, var(--color-divider)); }
  .scrubber__track { position: absolute; inset-inline: 0; top: calc(50% - 2px); height: 4px; overflow: hidden; border-radius: 2px; background: var(--color-divider); forced-color-adjust: none; }
  /* Scaled, not resized: as time moves, the compositor moves them and nothing repaints. */
  .scrubber__track i { position: absolute; inset: 0; transform-origin: left; will-change: transform; }
  .scrubber__recorded { background: var(--track); }
  .scrubber__played { background: var(--color-primary-text); }
  /* Where deviations are measured from: a flag over the track, apart from the events' ticks. */
  .scrubber__reference { position: absolute; top: calc(50% - 10px); width: 9px; height: 7px; margin-left: -4.5px; background: var(--color-primary-text); clip-path: polygon(0 0, 100% 0, 50% 100%); pointer-events: none; forced-color-adjust: none; }
  /* A tick over the track, pointed at all the way up from it. */
  .scrubber__event { position: absolute; inset-block: 0 calc(50% + 3px); width: 9px; min-height: 0; margin-left: -4px; padding: 0; border: 0; background: none !important; }
  .scrubber__event::after { content: ''; position: absolute; inset: auto 4px 0; height: 6px; background: var(--color-text-3); }
  .scrubber__event:hover::after { inset-inline: 3px; background: var(--color-text-1); }
  /* The input reaches one thumb radius past each end, so the thumb's center lands on both ends of the track. */
  .scrubber input { appearance: none; -webkit-appearance: none; position: absolute; inset: 0 -6px; width: calc(100% + 12px); height: 100%; min-height: 0;
    margin: 0; padding: 0; border: 0; border-radius: 0; background: transparent; cursor: pointer; }
  .scrubber input:disabled { cursor: default; }
  .scrubber:has(input:disabled) .scrubber__track { opacity: var(--opacity-disabled); }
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
    .scrubber__event::after { background: CanvasText; forced-color-adjust: none; }
    .scrubber input:focus-visible { outline: var(--focus-width) solid Highlight; outline-offset: -2px; }
  }
</style>
