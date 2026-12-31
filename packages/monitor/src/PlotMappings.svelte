<script lang="ts">
  import { monitoredNext } from 'mapping';
  import MappingEditor from 'mapping/MappingEditor.svelte';
  import type { Recordable } from 'run';
  import type { Snippet } from 'svelte';
  import { mark, type MenuItem } from 'ui';
  import Menu from 'ui/Menu.svelte';
  import AxisScale from './AxisScale.svelte';
  import type { Monitor } from './monitor.svelte.js';
  import { traceColors, type MonitorOptions } from './options.js';
  import { canColor, outputLabel, outputMenu, plotMark, plotted, traced, type Plotted } from './trace.js';

  /** What the plot draws of a run, along each axis and by color. */
  let { monitor }: { monitor: Monitor } = $props();
  const { trace, outputs, options } = $derived(monitor);

  interface Picker { readonly property: Plotted; readonly value: string; readonly next: string; readonly own: readonly MenuItem[]; readonly signals: readonly MenuItem[]; readonly scale: Snippet }
  const pickers = $derived.by((): Picker[] => {
    const picker = (property: Plotted, own: readonly MenuItem[], none: string, scale: Snippet, takes: (output: Recordable) => boolean): Picker => {
      const chosen = trace[property], label = chosen && outputLabel(outputs, chosen, property === 'y' ? trace.basis : 'value');
      return { property, own, scale, value: label ?? none, next: chosen && monitor.later(chosen) ? monitoredNext([chosen.output]) : '',
        signals: outputMenu(property, outputs, chosen, { takes, later: output => monitor.later(output), choose: output => monitor.select({ [property]: output }) }) };
    };
    const time = (axis: 'x' | 'y') => ({ label: 'Time', checked: !trace[axis], run: () => monitor.select({ [axis]: null }) });
    const colors = (Object.entries(traceColors) as [MonitorOptions['colorBy'], string][]).map(([colorBy, label]) => ({
      label, checked: !trace.color && options.colorBy === colorBy, run: () => { monitor.configure({ colorBy }); monitor.select({ color: null }); } }));
    return [
      picker('y', trace.x ? [time('y')] : [], trace.x ? 'Time' : 'None', y, () => true),
      picker('x', [time('x')], 'Time', x, x => !!traced(trace, { x })),
      picker('color', colors, traceColors[options.colorBy], color, color => canColor(trace, color)),
    ];
  });
</script>

{#snippet y()}<AxisScale {monitor} axis="y" />{/snippet}
{#snippet x()}<AxisScale {monitor} axis="x" />{/snippet}
{#snippet color()}<div class="colors"><MappingEditor {...monitor.coloring} look={monitor.look} /></div>{/snippet}

<div class="pickers" role="group" aria-label="Plot">
  {#each pickers as { property, value, next, own, signals, scale } (property)}
    {@const name = plotted[property]}
    {@const title = next || value}
    <Menu label={'Plot ' + name} groups={[own, signals, [{ label: 'Scale', icon: 'scale', panel: scale, width: 300 }]]}>
      {#snippet trigger(popup, expanded)}
        <button type="button" class="c-select" aria-label={`Plot ${name}: ${title}`} {title} aria-haspopup="menu" aria-expanded={expanded}
          aria-controls={popup} popovertarget={popup} {@attach mark(plotMark(property))}>
          <span><span class="name">{name}</span><span class={{ next }}>{value}</span></span>
        </button>
      {/snippet}
    </Menu>
  {/each}
</div>

<style>
  .pickers { display: flex; flex: 1; gap: var(--spacing-xs); min-width: 0; }
  /* Color gives way first. */
  .pickers > :global(.popover-anchor) { flex: 1 0 auto; max-width: 40%; }
  .pickers > :global(.popover-anchor:nth-last-child(1 of .popover-anchor)) { flex-shrink: 1; min-width: 0; max-width: none; }
  .name { margin-inline-end: var(--spacing-compact); color: var(--color-text-2); }
  /* It waits for the next run. */
  .next { color: var(--color-text-3); }
  /* A narrow dock keeps the values rather than the arrows. */
  @container dock (max-width: 26rem) { .c-select::after { display: none; } }
  .colors { padding: var(--spacing-sm); container: mapping / inline-size; }
</style>
