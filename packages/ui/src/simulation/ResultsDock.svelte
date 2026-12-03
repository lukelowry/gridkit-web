<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { ElementRef } from '@gridkit/library';
  import type { Preferences } from '../preferences/definitions.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import type { MonitorOptions, PlotAxis, PlotData } from './plot.js';
  import type { ArtifactName, TimeRange } from '@gridkit/solver';
  import type { RunSession } from './run.svelte.js';
  import { save } from '../ui/files.js';
  import { eventActions } from './solver-fields.js';
  import { speeds } from './playhead.svelte.js';
  import { channelsOf, pinnedSeriesLimit } from './channels.js';
  import { sameReference } from '../domain/entries.js';
  import { defaultBand, measureUnit, percentable } from '../domain/measure.js';
  import { colormapCss } from 'latkit';
  import { scaleTicks, type ColorScale } from '../ui/ramps.js';
  import { notify } from '../ui/toasts.svelte.js';
  import { errorMessage } from '../ui/errors.js';
  import ResultsPlot from './ResultsPlot.svelte';
  import Icon from '../ui/Icon.svelte';
  import Popover from '../ui/Popover.svelte';

  type Side = Preferences['resultsDock'];
  let { run, preferences, monitor, side, scale = null, collapsed = $bindable(false), ondock, onclose, onsettings, selected, hovered, onselect, onhover }: {
    selected: ElementRef | null; hovered: ElementRef | null;
    onselect: (ref: ElementRef | null) => void; onhover: (ref: ElementRef | null) => void;
    run: RunSession; preferences: PreferencesState; monitor: MonitorOptions; collapsed?: boolean;
    /** Where in the workspace the results lie. */
    side: Side;
    /** What the network's colors mean, for what it reads. */
    scale?: ColorScale | null;
    /** Moves the results to the other side; without it, they stay where they are. */
    ondock?: ((side: Side) => void) | undefined;
    /** Closes the results, discarding them. */
    onclose: () => void;
    onsettings?: () => void;
  } = $props();
  const labels: Record<ArtifactName, string> = { results: 'results', log: 'log' };
  /** Where the dock button moves the results from each side, drawn as the layout it makes. */
  const docks = {
    bottom: { to: 'right', label: 'Dock results on the right', icon: 'dock-right' },
    right: { to: 'bottom', label: 'Dock results at the bottom', icon: 'dock-bottom' },
  } as const;
  /** The plot last drawn here, whichever run it was of. */
  let drawn = $state.raw<PlotData>();
  $effect.pre(() => { if (run.plot) drawn = run.plot; });
  // One plot for the dock, never one per run: while a new run prepares, the plot goes on drawing what the run before it drew, and
  // the new run's results take over the same view as latkit can draw them, rather than starting the plot over.
  const plot = $derived(run.plot ?? (run.busy && !run.channels.length ? drawn : undefined));
  const time = $derived(run.playhead.time);
  $effect(() => {
    const session = run, settings = monitor;
    untrack(() => session.configureMonitor(settings));
  });
  let detail = $state<{ label: string; value: string; at: string } | null>(null);
  let measured = $state.raw<PlotAxis | null>(null);
  // The scrubber spans the plot's time axis and the times it shows, so each moment sits under the same moment on the plot. Where the
  // axis was last drawn holds while no plot is shown and across runs, so the rail stays put; its times are then the run's.
  const domain = $derived<TimeRange>(plot && measured ? [measured.from, measured.to] : run.timeline);
  const span = $derived(Math.max(domain[1] - domain[0], Number.EPSILON));
  const fraction = (at: number) => Math.min(1, Math.max(0, (at - domain[0]) / span));
  const percent = (at: number) => `${fraction(at) * 100}%`;
  const marks = $derived(run.events.filter(event => event.time >= domain[0] && event.time <= domain[1]));
  const seconds = (at: number) => at.toFixed(2);
  const deviating = $derived(run.basis !== 'value');
  const measuredFrom = $derived(run.reference ?? run.range[0]);
  const unit = $derived(run.quantity?.unit);
  const displayUnit = $derived(run.quantity ? measureUnit(unit, run.basis) : '');
  const selectedChannel = $derived(run.quantity && selected ? channelsOf(run.quantity, [selected])[0] : undefined);
  const canPin = $derived(!!selectedChannel && run.pinned.length < pinnedSeriesLimit && !run.pinned.some(ref => sameReference(ref, selected)));
  $effect(() => { const session = run, ref = selected; untrack(() => session.focusPlot(ref)); });
  const scopes = $derived([...new Set(run.quantities.map(quantity => quantity.scope))]);
  const contentId = $props.id();
  let plotAttempt = $state(0);
  let plotView = $state<ResultsPlot>();
  /** A plot that cannot draw starts again in a new view; results it could not read it reads again itself. */
  async function retryPlot() {
    plotAttempt++;
    await tick();
    plotView?.focus();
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

<!-- A hidden tab stops playing back; a run still recording is followed again once the tab shows. -->
<svelte:document onvisibilitychange={() => run.playhead.visible(!document.hidden, run.following)} />
<section class={['results-dock', side]} aria-label="Simulation">
  <div class="results-toolbar">
    <div class="results-measure">
      <select class="results-quantity" aria-label="Plot quantity" title={run.quantity?.label}
        disabled={!run.quantities.length} value={run.quantity?.key ?? ''}
        onchange={event => run.select(event.currentTarget.value)}>
        <button type="button"><selectedcontent></selectedcontent></button>
        {#if !run.quantities.length}<option value="">{run.busy ? 'Preparing results…' : 'No quantities'}</option>{/if}
        {#each scopes as scope (scope)}
          <optgroup label={scope}>
            {#each run.quantities.filter(quantity => quantity.scope === scope) as quantity (quantity.key)}<option value={quantity.key}>{quantity.label}</option>{/each}
          </optgroup>
        {/each}
      </select>
      {#if displayUnit}<span class="field-unit" aria-label={run.basis === 'value' ? displayUnit : `${run.basis === 'percent' ? 'Percent change' : 'Change'}, ${displayUnit}`}>
        {run.basis === 'percent' ? '% change' : `${run.basis === 'change' ? 'Δ ' : ''}${displayUnit}`}
      </span>{/if}
    </div>
    <div class="results-panel-actions">
      <Popover label="Plot options" width={256} align="end">
        {#snippet trigger(popup)}<button class="c-icon-btn" aria-label="Plot options" title="Plot options" aria-haspopup="dialog" popovertarget={popup}><Icon name="more" /></button>{/snippet}
        {#snippet children(close)}
          <fieldset class="c-options" disabled={!run.quantity}>
            <legend>Display</legend>
            {#each [{ value: 'value', label: 'Value' }, { value: 'change', label: 'Change' }, { value: 'percent', label: 'Percent change' }] as choice (choice.value)}
              <label class="c-action" title={choice.value === 'percent' && !percentable(unit) ? 'Percent change is unavailable for angles.' : undefined}>
                <input type="radio" name={`${contentId}-basis`} value={choice.value} checked={run.basis === choice.value}
                  disabled={choice.value === 'percent' && !percentable(unit)}
                  onchange={() => run.measure(choice.value as typeof run.basis)} />{choice.label}
              </label>
            {/each}
          </fieldset>
          <fieldset class="c-options" disabled={!run.quantity}>
            <legend>Series</legend>
            <label class="c-action"><input type="radio" name={`${contentId}-series`} checked={run.plotMode === 'all'}
              onchange={() => run.setPlotMode('all')} />All series ({(run.quantity?.channels.length ?? 0).toLocaleString()})</label>
            <label class="c-action"><input type="radio" name={`${contentId}-series`} checked={run.plotMode === 'focused'}
              onchange={() => run.setPlotMode('focused')} />Selected and pinned</label>
            <button class="c-action" type="button" disabled={!canPin} title={`Pin up to ${pinnedSeriesLimit} elements to compare their traces.`}
              onclick={() => { if (selected) run.pinPlot(selected); }}>Pin selected element</button>
            {#each run.pinned as ref (ref.id)}
              <button class="c-action" type="button" aria-label={`Unpin ${ref.label}`} onclick={() => run.unpinPlot(ref)}><Icon name="close" />{ref.label}</button>
            {/each}
          </fieldset>
          {#if deviating}
            <div class="c-options" role="group" aria-label="Reference">
              <span class="c-options__label">Reference at {seconds(measuredFrom)} s</span>
              <button class="c-action" type="button" disabled={run.reference === null} onclick={() => { close(); run.measure(run.basis, null); }}><Icon name="reference" />From start</button>
              <button class="c-action" type="button" disabled={!run.recorded} onclick={() => { close(); run.measure(run.basis, run.playhead.time); }}><Icon name="reference" />From current time</button>
            </div>
          {/if}
          <div class="c-options">
            <button class="c-action" type="button" disabled={!run.busy || run.live} onclick={() => { close(); run.follow(); }}><Icon name="play" />Follow live</button>
            <button class="c-action" type="button" disabled={!plot} onclick={() => { close(); run.fit(); }}><Icon name="fit" />Fit plot</button>
            {#if onsettings}<button class="c-action" type="button" onclick={() => { close(); onsettings?.(); }}>Monitor settings…</button>{/if}
          </div>
          {#if scale}
            <div class="color-scale">
              <span class="property-label">{scale.name}</span>
              <i class="c-ramp" style:background={colormapCss(scale.map, scale.fit)}></i>
              <div class="ticks">{#each scaleTicks(scale.map, scale.domain, scale.signed) as tick (tick.at)}<span style:--at={tick.at}>{tick.text}</span>{/each}</div>
              {#if deviating}
                <span class="c-field"><span class="c-field__suffix">±</span>
                  <input aria-label="Network color band" type="number" min="0" step="any" placeholder={String(defaultBand(run.networkMeasure))} value={run.band ?? ''}
                    oninput={event => { const value = event.currentTarget.valueAsNumber; run.band = value > 0 ? value : null; }} />
                </span>
              {/if}
            </div>
          {/if}
          <div class="c-options">
            {#each run.artifacts as artifact (artifact.name)}
              {#if 'href' in artifact}
                <a class="c-action" href={artifact.href} download={artifact.file} onclick={close}><Icon name="download" />Download {labels[artifact.name]}</a>
              {:else}
                <!-- Made only when asked: the save starts in this click, which a save picker needs. -->
                <button class="c-action" type="button" onclick={() => { close(); save(artifact.file, artifact.write).catch(cause => notify(errorMessage(cause))); }}><Icon name="download" />Download {labels[artifact.name]}</button>
              {/if}
            {/each}
            <!-- What this run was given, which the solver settings may since have left: a solver file to keep beside its case. -->
            <button class="c-action" type="button" onclick={() => { close(); save(run.settingsDownload.file, run.settingsDownload.text).catch(cause => notify(errorMessage(cause))); }}><Icon name="download" />Download run's solver settings</button>
          </div>
          {#if side === 'bottom'}
            <div class="c-options">
              <button class="c-action" type="button" aria-label={collapsed ? 'Expand results' : 'Collapse results'} aria-expanded={!collapsed} aria-controls={contentId}
                onclick={() => { close(); collapsed = !collapsed; }}><Icon name={collapsed ? 'up' : 'chevron'} />{collapsed ? 'Expand' : 'Collapse'}</button>
            </div>
          {/if}
        {/snippet}
      </Popover>
      {#if ondock}
        {@const move = docks[side]}
        <button type="button" class="c-icon-btn" aria-label={move.label} title={move.label} onclick={() => ondock?.(move.to)}><Icon name={move.icon} /></button>
      {/if}
      <button class="c-icon-btn" aria-label="Close results" title="Close and discard results" onclick={onclose}><Icon name="close" /></button>
    </div>
  </div>
  <div id={contentId} class="results-content" hidden={collapsed && side === 'bottom'}>
    <!-- Controls stay visible while the plot uses the remaining height. -->
    <div class="results-body">
      {#if plot?.groups}
        <p class="series-count" role="status">{plot.quantity.channels.length} series in {plot.groups.length} {plot.groups.length === 1 ? 'band' : 'bands'} (minimum, mean and maximum)</p>
      {:else if run.plotMode === 'focused' && run.quantity}
        <p class="series-count" role="status">Showing {plot?.quantity.channels.length ?? 0} of {run.quantity.channels.length} series (selected and pinned)</p>
      {/if}
      {#if plot}
        <!-- One view for the run: a new quantity, measure, or set of series changes what it draws, never the canvas. -->
        {#key plotAttempt}
          <ResultsPlot bind:this={plotView} {selected} {hovered} {onselect} {onhover} ondetail={next => { detail = next; }} {plot} opening={run.plotOpening}
            playhead={run.playhead} {preferences} {monitor} onretry={retryPlot} onseek={at => run.seek(at)} onviewport={viewport => run.viewport(viewport)} onaxis={next => { measured = next; }} />
        {/key}
      {:else}
        <p class="results-empty" role="status">{run.plotMode === 'focused' && run.quantity
          ? 'Select an element in Network or Table to plot it. Pin selections in Plot options to compare.'
          : run.busy ? 'Preparing results…' : 'No simulation results.'}</p>
      {/if}
    </div>
    <!-- The measured plot axis owns the rail; controls never shorten or offset its domain. -->
    <div class="timeline">
      <div class="scrubber" style:left={`${measured?.left ?? 8}px`} style:right={`${measured?.right ?? 8}px`}>
        <div class="scrubber__track" aria-hidden="true">
          <i class="scrubber__recorded" style:transform={`scaleX(${fraction(run.range[1])})`}></i>
          <i class="scrubber__played" style:transform={`scaleX(${fraction(time)})`}></i>
        </div>
        {#if deviating}<span class="scrubber__reference" aria-hidden="true" style:left={percent(measuredFrom)}></span>{/if}
        <div class="scrubber__marks" aria-hidden="true">
          {#each marks as event, index (index)}<span style:left={percent(event.time)} title={`${eventActions[event.type].label} at ${event.time} s`}></span>{/each}
        </div>
        <input bind:this={scrubber} aria-label="Simulation time" aria-valuetext={`${seconds(time)} seconds`} type="range" step="any" disabled={!run.recorded} oninput={event => {
          const input = event.currentTarget;
          const at = Math.max(run.range[0], Math.min(run.range[1], input.valueAsNumber));
          input.valueAsNumber = at;
          run.seek(at);
        }} />
      </div>
    </div>
    <div class="playback">
      <button class="c-icon-btn" aria-label={run.playing ? 'Pause' : 'Play'} title={run.playing ? 'Pause' : 'Play'}
        disabled={!run.recorded} onclick={() => run.play(!run.playing)}><Icon name={run.playing ? 'pause' : 'play'} /></button>
      <div class="playback-meta">
        <output class="time" aria-label="Current simulation time" aria-live="off"><span class="time-label">Time</span> {seconds(time)} <span class="time-duration">/ {seconds(run.timeline[1])}</span> <span>s</span></output>
        <output class="trace-detail" aria-label="Hovered series" aria-live="off" title={detail ? [detail.label, detail.value, detail.at].filter(Boolean).join(' / ') : undefined}><bdi>{detail?.label ?? ''}</bdi> <span>{detail?.value ?? ''}</span> <span>{detail?.at ?? ''}</span></output>
        <select class="speed" aria-label="Playback speed" bind:value={run.playhead.speed} disabled={!run.recorded || run.following}>
          <button type="button"><selectedcontent></selectedcontent></button>
          {#each speeds as speed (speed)}<option value={speed}>{speed}×</option>{/each}
        </select>
      </div>
    </div>
  </div>
</section>

<style>
  .results-dock { display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%;
    container: results / inline-size; border-top: 1px solid var(--color-border); background: var(--color-surface-1); font: var(--type-compact); }
  .results-dock.right { border-top: 0; border-left: 1px solid var(--color-border); }
  .results-toolbar { display: flex; align-items: center; flex: none; gap: var(--spacing-xs); padding: var(--spacing-2xs) var(--spacing-xs); }
  /* At the side the results reach the top: their toolbar stands as tall as the header beside it, one line beneath both. */
  .right .results-toolbar { min-block-size: calc(var(--spacing-touch-h) + 2 * var(--spacing-xs)); }
  .right .results-content { border-top-color: var(--color-border); }
  .results-panel-actions { display: flex; align-items: center; flex: none; gap: var(--spacing-2xs); margin-inline-start: auto; }
  .results-measure { flex: 1; display: flex; align-items: center; gap: var(--spacing-xs); min-width: 0; }
  .results-quantity { flex: 1; width: 0; max-width: 18rem; min-width: 0; text-overflow: ellipsis; white-space: nowrap; }
  .results-measure > .field-unit { flex: none; margin: 0; white-space: nowrap; }
  .results-content { display: flex; flex: 1; flex-direction: column; min-height: 0; overflow: hidden; border-top: 1px solid var(--color-divider); }
  .results-body { display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden; }
  .series-count { flex: none; margin: 0; padding: var(--spacing-2xs) var(--spacing-sm); color: var(--color-text-2); font: var(--type-caption); }
  .results-body :global(.plot-canvas) { flex: 1; }
  select { width: auto; min-height: var(--control-height); border-color: transparent; background-color: transparent; padding-block: var(--spacing-2xs); }
  /* What the network's colors mean, in the options, opening them above the commands. */
  .color-scale { display: grid; gap: var(--spacing-xs); padding: var(--spacing-sm); border-bottom: 1px solid var(--color-border); }
  .ticks { position: relative; height: 1.1rem; color: var(--color-text-3); font: var(--type-caption); font-variant-numeric: tabular-nums; }
  /* Each value centers under its place, the ends held inside the ramp. */
  .ticks span { position: absolute; left: calc(var(--at) * 100%); transform: translateX(calc(var(--at) * -100%)); white-space: nowrap; }
  .time { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; contain: layout paint; white-space: nowrap; }
  .time span { color: var(--color-text-3); }
  .time-label { font: var(--type-caption); margin-right: var(--spacing-xs); }
  .speed { flex: none; text-align-last: right; }
  .results-empty { margin: 0; height: 100%; display: grid; place-items: center; padding: 16px 12px; color: var(--color-text-2); }
  .timeline { position: relative; flex: none; height: 24px; }
  .playback { display: flex; align-items: center; flex: none; gap: 4px; padding: 0 4px; border-top: 1px solid var(--color-divider); }
  .playback-meta { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; }
  .time, .speed { flex: none; }
  .trace-detail { display: flex; align-items: baseline; gap: 6px; flex: 1; min-width: 0; overflow: hidden;
    font: var(--type-caption); font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--color-text-2); }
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
