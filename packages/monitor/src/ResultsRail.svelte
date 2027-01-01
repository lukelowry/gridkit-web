<script lang="ts">
  import { monitoredNext } from 'mapping';
  import MappingEditor from 'mapping/MappingEditor.svelte';
  import { isStep, type Recordable } from 'run';
  import type { Snippet } from 'svelte';
  import { mark, type MenuItem } from 'ui';
  import Icon from 'ui/Icon.svelte';
  import IconButton from 'ui/IconButton.svelte';
  import Menu from 'ui/Menu.svelte';
  import AxisScale from './AxisScale.svelte';
  import type { Monitor } from './monitor.svelte.js';
  import { traceColors, type MonitorOptions } from './options.js';
  import { canColor, outputLabel, outputMenu, plotMark, plotted, traced, type Plotted } from './trace.js';

  /** What the plot draws of a run, along each axis and by color, and whether it shows or the summary of the run's solve. */
  let { monitor }: { monitor: Monitor } = $props();
  const { trace, outputs, options, run } = $derived(monitor);
  const views = { plot: { label: 'Plot', icon: 'plot' }, summary: { label: 'Summary', icon: 'solver' } } as const;
  /** A value of IDA's steps is one line against time: nothing else runs across it or colors it. */
  const steps = $derived(!!trace.y && isStep(trace.y)), elements = $derived(outputs.filter(output => !isStep(output)));

  interface Picker { readonly property: Plotted; readonly disabled: boolean; readonly value: string; readonly own: readonly MenuItem[]; readonly signals: readonly MenuItem[]; readonly scale: Snippet }
  const pickers = $derived.by((): Picker[] => {
    const picker = (property: Plotted, own: readonly MenuItem[], none: string, scale: Snippet, offered: readonly Recordable[], takes: (output: Recordable) => boolean): Picker => {
      const chosen = trace[property];
      return { property, own, scale, disabled: monitor.view !== 'plot' || property === 'color' && steps,
        value: !chosen ? none : monitor.later(chosen) ? monitoredNext([chosen.output]) : outputLabel(outputs, chosen, property === 'y' ? trace.basis : 'value'),
        signals: outputMenu(property, offered, chosen, { takes, later: output => monitor.later(output), choose: output => monitor.select({ [property]: output }) }) };
    };
    const time = (axis: 'x' | 'y') => ({ label: 'Time', checked: !trace[axis], run: () => monitor.select({ [axis]: null }) });
    const colors = (Object.entries(traceColors) as [MonitorOptions['colorBy'], string][]).map(([colorBy, label]) => ({
      label, checked: !trace.color && options.colorBy === colorBy, run: () => { monitor.configure({ colorBy }); monitor.select({ color: null }); } }));
    return [
      picker('y', trace.x ? [time('y')] : [], trace.x ? 'Time' : 'None', y, outputs, () => true),
      picker('x', [time('x')], 'Time', x, elements, x => !!traced(trace, { x })),
      picker('color', colors, steps ? 'None' : traceColors[options.colorBy], color, elements, color => canColor(trace, color)),
    ];
  });
</script>

{#snippet y()}<AxisScale {monitor} axis="y" />{/snippet}
{#snippet x()}<AxisScale {monitor} axis="x" />{/snippet}
{#snippet color()}<div class="colors"><MappingEditor {...monitor.coloring} look={monitor.look} /></div>{/snippet}

<div class="buttons" role="group" aria-label="Plot">
  {#each pickers as { property, disabled, value, own, signals, scale } (property)}
    {@const name = plotted[property]}
    {@const label = `Plot ${name}: ${value}`}
    <Menu label={'Plot ' + name} align="side" groups={[own, signals, [{ label: 'Scale', icon: 'scale', panel: scale, width: 300 }]]}>
      {#snippet trigger(popup, expanded)}
        <button type="button" class="c-icon-btn axis" {disabled} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={expanded}
          aria-controls={popup} popovertarget={popup} {@attach mark(plotMark(property))}>{#if property === 'color'}<Icon name="palette" />{:else}{name}{/if}</button>
      {/snippet}
    </Menu>
  {/each}
</div>
<div class="buttons" role="group" aria-label="View">
  {#each ['plot', 'summary'] as const as view (view)}
    <IconButton {...views[view]} aria-pressed={monitor.view === view} disabled={view === 'summary' && !(run?.recorded && run.solved)} onclick={() => { monitor.view = view; }} />
  {/each}
</div>

<style>
  .buttons { display: flex; flex-direction: column; gap: var(--spacing-2xs); min-height: 0; }
  /* A short dock has room for all of them, each less tall. */
  .buttons > :global(:is(.popover-anchor, .c-icon-btn)) { flex: 0 1 var(--control-height); min-height: 24px; }
  .axis { block-size: auto; min-height: 0; font-weight: var(--weight-emphasis); }
  .colors { padding: var(--spacing-sm); container: mapping / inline-size; }
</style>
