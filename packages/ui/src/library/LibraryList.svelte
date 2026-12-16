<script lang="ts">
  import { tick } from 'svelte';
  import type { LibraryCase } from '@gridkit/library';
  import Icon from '../ui/Icon.svelte';

  let { groups, opening, onchoose }: {
    groups: { label: string; heading: boolean; cases: readonly LibraryCase[] }[];
    opening: string; onchoose: (entry: LibraryCase) => void;
  } = $props();
  let viewport: HTMLDivElement;
  let height = $state(0), rowHeight = $state(32), offset = $state(0);
  const sections = $derived.by(() => {
    let end = 0;
    return groups.map(group => {
      const start = end, first = start + Number(group.heading);
      end = first + group.cases.length;
      return { ...group, start, first, end };
    });
  });
  const count = $derived(sections.at(-1)?.end ?? 0);
  const size = $derived(Math.max(1, rowHeight));
  const first = $derived(Math.max(0, Math.min(count, Math.floor(offset / size)) - 4));
  const end = $derived(Math.min(count, Math.ceil((offset + height) / size) + 4));
  const visible = $derived(sections.filter(section => section.end > first && section.start < end));

  async function focusRow(index: number) {
    if (index < 0 || index >= count) return false;
    const top = index * size;
    if (top < viewport.scrollTop) viewport.scrollTop = top;
    else if (top + size > viewport.scrollTop + height) viewport.scrollTop = top + size - height;
    offset = viewport.scrollTop;
    await tick();
    const button = viewport.querySelector<HTMLButtonElement>(`[data-row="${index}"]`);
    button?.focus({ preventScroll: true });
    return !!button;
  }
  export async function focusCase(path: string) {
    for (const section of sections) {
      const index = section.cases.findIndex(entry => entry.path === path);
      if (index >= 0) return focusRow(section.first + index);
    }
    return false;
  }
  function navigate(event: KeyboardEvent, index: number) {
    let next: number;
    if (event.key === 'Home') next = sections[0]!.first;
    else if (event.key === 'End') next = count - 1;
    else {
      const step = event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey) ? 1
        : event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey) ? -1 : 0;
      if (!step) return;
      next = index + step;
      if (sections.some(section => section.heading && section.start === next)) next += step;
    }
    if (next < 0 || next >= count) return;
    event.preventDefault();
    void focusRow(next);
  }
</script>

<div class="library-list c-scroll-region" bind:this={viewport} bind:clientHeight={height} onscroll={() => { offset = viewport.scrollTop; }}>
  <div class="measure" aria-hidden="true" bind:offsetHeight={rowHeight}></div>
  <ul aria-label="Cases" style:padding-top={first * size + 'px'} style:padding-bottom={(count - end) * size + 'px'}>
    {#each visible as section (section.start)}
      {@const start = Math.max(0, first - section.first)}
      <li>
        {#if section.heading && first <= section.start}<h3 title={section.label}>{section.label}</h3>{/if}
        <ul aria-label={section.label}>
          {#each section.cases.slice(start, end - section.first) as entry, i (entry.path)}
            {@const index = section.first + start + i}
            <li aria-posinset={start + i + 1} aria-setsize={section.cases.length}>
              <button type="button" class="c-action library__entry" data-row={index} title={entry.path}
                aria-busy={opening === entry.path} disabled={!!opening} onkeydown={event => navigate(event, index)} onclick={() => onchoose(entry)}>
                <Icon name="network" /><span class="library__title">{entry.stem}</span>
                {#if entry.partitions.length}
                  <small><Icon name="partition" />{entry.partitions.length}
                    <span class="sr-only">{entry.partitions.length === 1 ? 'partition file' : 'partition files'}</span>
                  </small>
                {/if}
                {#if entry.states.length}<span class="next"><Icon name="next" /></span>{/if}
              </button>
            </li>
          {/each}
        </ul>
      </li>
    {/each}
  </ul>
</div>

<style>
  .library-list { position: relative; flex: 1; min-block-size: 0; }
  .measure { position: absolute; visibility: hidden; width: 1px; height: var(--control-height); }
  ul { margin: 0; padding: 0; list-style: none; }
  h3, button { box-sizing: border-box; height: var(--control-height); }
  h3 { margin: 0; align-content: center; padding-inline: var(--spacing-sm); color: var(--color-text-3); font: var(--type-caption); }
  h3, .library__title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .library__title { min-width: 0; color: var(--color-text-1); }
  small { display: flex; gap: var(--spacing-xs); align-items: center; color: var(--color-text-2); }
  .next { display: flex; margin-inline-start: auto; }
</style>
