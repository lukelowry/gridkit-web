<script lang="ts">
  import { eventTypes } from 'formats';
  import type { RunSession } from 'run';
  import { errorMessage } from 'ui';
  import Icon from 'ui/Icon.svelte';
  import Tip from 'ui/Tip.svelte';
  import { eventText, solveSummary, type Part } from './summary.js';

  /** What GridKit says of a run's solve: where its time went, what became of its steps, and what each interval between events took. */
  let { run }: { run: RunSession } = $props();
  const id = $props.id();
  const eventsAt = (time: number) => run.events.filter(event => Math.abs(event.time - time) < 1e-9);
  /** The most characters a column takes, in any of the tables. */
  const longest = (column: 'count' | 'time', ...tables: (readonly Part[])[]) => Math.max(...tables.flat().map(part => part[column].length));
</script>

{#snippet columns()}<colgroup><col class="name" /><col class="count" /><col class="time" /><col class="bars" /><col class="percent" /></colgroup>{/snippet}
{#snippet row({ name, within, count, time, share, percent }: Part, from?: number)}
  {@const events = from === undefined ? [] : eventsAt(from)}
  <tr class={{ within, none: !share }}>
    <th scope="row">{#if from !== undefined}<span class="symbol">{#if events.length}<Tip text={events.map(eventText).join('\n')}>
      {#each new Set(events.map(({ type }) => eventTypes[type]!.icon)) as icon (icon)}<Icon name={icon} />{/each}</Tip>{/if}</span>{/if}{name}</th>
    <td>{count}</td><td>{time}</td><td>{#if share}<i class="bar" style:inline-size="{share * 100}%"></i>{/if}</td><td>{percent}</td>
  </tr>
{/snippet}

<!-- What scrolls takes focus, so the keyboard reaches all of it. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="c-scroll-region c-sections" role="region" aria-label="Summary" tabindex="0">
  {#await run.solverOutput() then solve}
    {@const { unit, total, timing, steps, intervals, failure } = solveSummary(solve, run.timeline[1])}
    <div style:--count="{longest('count', timing, steps, intervals)}ch" style:--time="{longest('time', timing, intervals)}ch">
      <table class="c-table" aria-labelledby="{id}-timing">
        {@render columns()}
        <thead><tr><td><h3 id="{id}-timing">Timing</h3></td><th scope="col">Calls</th><th scope="col">Time <span class="field-unit">{unit}</span></th><td></td><th scope="col">Share</th></tr></thead>
        <tbody>
          {#each timing as part, i (i)}{@render row(part)}{/each}
          <tr class="total"><th scope="row">Total</th><td></td><td>{total}</td><td></td><td></td></tr>
        </tbody>
      </table>
      <div>
        <table class="c-table" aria-labelledby="{id}-steps">
          {@render columns()}
          <thead><tr><td colspan="5"><h3 id="{id}-steps">Steps</h3>{#if failure}<Tip text={failure}><i class="failure"></i></Tip>{/if}</td></tr></thead>
          <tbody>{#each steps as part (part.name)}{@render row(part)}{/each}</tbody>
        </table>
        {#if intervals.length}
          <table class="c-table" aria-labelledby="{id}-intervals">
            {@render columns()}
            <thead><tr><td><h3 id="{id}-intervals">Simulated time <span class="field-unit">s</span></h3></td><th scope="col">Steps</th><th scope="col">Time <span class="field-unit">{unit}</span></th><td></td><th scope="col">Share</th></tr></thead>
            <tbody>{#each intervals as interval (interval.from)}{@render row(interval, interval.from)}{/each}</tbody>
          </table>
        {/if}
      </div>
    </div>
  {:catch cause}
    <p class="c-error" role="alert">{errorMessage(cause)}</p>
  {/await}
</div>

<style>
  .c-sections > div > div { display: grid; gap: inherit; }
  /* The tables' columns line up with each other, and the bars take the width they leave. */
  table { table-layout: fixed; inline-size: 100%; }
  .name { inline-size: clamp(7.5rem, 38cqi, 10rem); }
  .count { inline-size: calc(max(2.25rem, var(--count)) + var(--spacing-sm)); }
  .time { inline-size: calc(max(3.5rem, var(--time)) + var(--spacing-sm)); }
  .percent { inline-size: calc(2.25rem + var(--spacing-sm)); }
  thead tr { block-size: var(--control-height); }
  tr > :not(:first-child) { padding-inline-start: var(--spacing-sm); text-align: end; }
  h3 { display: inline; }
  thead .field-unit { margin-inline-start: 0; }
  h3 + :global(.tip) { margin-inline-start: var(--spacing-sm); }

  .within { color: var(--color-text-2); }
  .within > :first-child { padding-inline-start: var(--spacing-lg); }
  .total { font-weight: var(--weight-emphasis); }
  /* What took nothing recedes, so what took the time and the steps stands out. */
  .none > td { color: var(--color-text-3); }
  .symbol { display: inline-flex; vertical-align: middle; min-inline-size: 16px; margin-inline-end: var(--spacing-xs); }

  .bar { display: block; min-inline-size: 1px; block-size: 6px; border-radius: var(--radius-sm); background: var(--color-primary-text); forced-color-adjust: none; }
  .within .bar { opacity: 0.45; }
  /* A narrow dock has no room beside the numbers: a bar runs along the foot of its row instead, and a long name wraps.
     Where large text leaves less than its longest word, the table scrolls. */
  @container dock (max-width: 22rem) {
    table { min-inline-size: calc(7.25rem + max(2.25rem, var(--count)) + max(3.5rem, var(--time)) + 3 * var(--spacing-sm)); }
    .name { inline-size: auto; }
    .bars { inline-size: 0; }
    tr { position: relative; }
    tr > :first-child { white-space: normal; }
    .within > :first-child { padding-inline-start: var(--spacing-md); }
    tr > :nth-child(4) { padding: 0; }
    .bar { position: absolute; inset: auto auto 0 0; block-size: 3px; }
  }
  .failure { inline-size: 10px; block-size: 10px; border-radius: 50%; background: var(--color-failure); forced-color-adjust: none; }
  .c-error { padding: var(--spacing-md); }
</style>
