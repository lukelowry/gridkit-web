<script lang="ts">
  import { flushSync, untrack } from 'svelte';
  import Icon from 'ui/Icon.svelte';
  import IconButton from 'ui/IconButton.svelte';
  import Segments from 'ui/Segments.svelte';
  import { getNotices, marked, viewportBounds } from 'ui';
  import { Aim } from './aim.js';
  import { clearest, corners, type Box } from './corner.js';
  import type { Tutorial } from './steps.js';
  import type { Tutorials } from './tutorials.svelte.js';

  let { tutorials, waiting, stage }: {
    tutorials: Tutorials;
    /** Whether a dialog leaves the page under it inert: the tutorial waits for it to close. */
    waiting: boolean;
    /** The workspace: the note keeps to its corners. */
    stage: HTMLElement | undefined;
  } = $props();
  const notices = getNotices();
  const live = $derived(waiting ? null : tutorials.current ?? tutorials.finished);
  /** The step the note shows and the light is on, or the tutorial just finished. It trails `live`, so a step's result shows first. */
  let shown = $state.raw<typeof live>(null);
  /** How far along the step's path the control to use now is. */
  let hop = $state(0);
  /** While the note's words change. */
  let turning = $state(false);
  let light: HTMLDivElement, note: HTMLDivElement, sheet: HTMLDivElement;
  const aim = new Aim<HTMLElement>();
  /** How many steps are done: the live step runs ahead of the one shown. */
  const done = $derived.by(() => {
    if (!shown) return 0;
    const ahead = live?.tutorial === shown.tutorial ? live : shown;
    return ahead.kind === 'finished' ? shown.tutorial.steps.length : ahead.at;
  });

  /** How long a step's result shows before the next step, and how long the note's words take to leave. */
  const dwell = 350, turn = 90;
  /** Whether the note's own button passed the step: there is nothing on the page to show first. */
  let asked = false;
  $effect(() => {
    const next = live, current = untrack(() => shown);
    if (!next || next === current) return;
    if (!current) { shown = next; return; }
    const wait = asked ? 0 : dwell;
    asked = false;
    // A step done on the page: its menus close over what it changed.
    if (wait) for (const menu of document.querySelectorAll<HTMLElement>('[popover="auto"]:popover-open')) menu.hidePopover();
    let timer = setTimeout(() => {
      turning = true;
      timer = setTimeout(() => { shown = next; turning = false; }, turn);
    }, wait);
    return () => { clearTimeout(timer); turning = false; };
  });

  // Each step is said as the note shows it, in the workspace's own voice: the note arrives with the case, too late to say its first.
  $effect(() => {
    if (shown?.kind === 'step') {
      const { tutorial, at, step } = shown;
      const path = `Step ${at + 1} of ${tutorial.steps.length}: ${step.path.join(', ')}.`;
      void notices.announce(step.text ? path + ' ' + step.text : path);
    } else if (shown) void notices.announce(`${shown.tutorial.title}: tutorial complete.`);
  });
  /** The note's own button, on a step that has one and on a finished tutorial. */
  let button = $state<HTMLButtonElement>();
  // It is the last control on the page, far from where the step before left focus: focus goes to it, unless a field is being filled in.
  $effect(() => { if (!document.activeElement?.matches('input, textarea, select')) button?.focus({ preventScroll: true }); });

  /** How far the light reaches past its control, and how near a control is for the light to slide to it. */
  const reach = 3, near = 200;
  /** How long a slide takes, and the light and note to leave, as their styles say. */
  const slide = 180, leave = 150;
  /** Whether the light dims the page, whether its hole is open, and whether it slides to its control. */
  let dim = $state(false), open = $state(false), sliding = $state(false);
  /** Since when it slides. */
  let slid = -Infinity;
  /** The corner the note is in, and whether and since when it is leaving it for another. */
  let corner = $state(0), away = $state(true), left = -Infinity;

  const boxOf = (node: HTMLElement | null): Box | null => {
    if (!node?.isConnected || !node.checkVisibility()) return null;
    const { x, y, width: w, height: h } = node.getBoundingClientRect();
    return { x, y, w, h };
  };
  /** Where the light last was, which its control may have left. */
  let last: Box | null = null;
  const beside = (control: HTMLElement) => {
    const to = boxOf(control);
    return !!to && !!last && Math.hypot(to.x + to.w / 2 - last.x - last.w / 2, to.y + to.h / 2 - last.y - last.h / 2) < near;
  };
  const place = (node: HTMLElement, sides: Record<string, number>) => {
    for (const [side, at] of Object.entries(sides)) node.style.setProperty(side, Math.round(at) + 'px');
  };

  /** Puts the light on the control to use now: the last of the step's own. */
  function point(now: number) {
    // A step passed holds the light until the note's words leave, and the light is on the next step's control when its words arrive.
    const step = turning ? live : shown;
    if (step?.kind !== 'step') aim.clear();
    else if (live === step) {
      const { lit, leaving } = aim, path = marked(step.step.marks);
      if (aim.at(now, step, path, beside)) {
        slid = lit && aim.lit && !leaving ? now : -Infinity;
        hop = Math.max(0, path.indexOf(aim.lit!));
        aim.lit?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
    const box = aim.leaving ? null : boxOf(aim.lit), page = viewportBounds();
    dim = !!aim.lit;
    open = !!box;
    const slides = now - slid < slide;
    // Its style slides it only where set before it moves.
    if (slides !== sliding) { sliding = slides; flushSync(); }
    if (box) {
      last = box;
      const left = Math.max(page.left + 2, box.x - reach), top = Math.max(page.top + 2, box.y - reach);
      place(light, { left, top, width: Math.min(page.right - 2, box.x + box.w + reach) - left, height: Math.min(page.bottom - 2, box.y + box.h + reach) - top });
    }
    return box;
  }
  /** The menus and messages open over the page as of the last frame. */
  let over: HTMLElement[] = [];
  /** Keeps the light and the note over a menu from the frame it opens in, before it is drawn undimmed: its rows are controls too. */
  function lift() {
    const layers = [...document.querySelectorAll<HTMLElement>(':popover-open')].filter(layer => layer !== light && layer !== note);
    if (layers.some(layer => layer.popover === 'auto' && !over.includes(layer))) for (const layer of [light, note]) { layer.hidePopover(); layer.showPopover(); }
    over = layers;
  }
  /** Puts the note in the corner where it covers least: it fades where it is, and shows again in the other. */
  function dock(now: number, lit: Box | null) {
    const page = viewportBounds(), area = stage?.getBoundingClientRect() ?? page;
    const tall = sheet.offsetHeight + note.offsetHeight - note.clientHeight;
    const spots = corners({ left: Math.max(page.left, area.left), top: Math.max(page.top, area.top),
      right: Math.min(page.right, area.right), bottom: Math.min(page.bottom, area.bottom) }, note.offsetWidth, tall);
    const focus = document.activeElement, held = focus instanceof HTMLElement && focus !== document.body && !note.contains(focus);
    const next = clearest(spots, corner, { lit, focused: held ? boxOf(focus) : null, over: over.flatMap(layer => boxOf(layer) ?? []) });
    if (away && now - left >= leave) { corner = next; away = false; }
    else if (!away && next !== corner) { away = true; left = now; }
    // At the foot it grows upward from its corner.
    const { x, y } = spots[corner]!;
    place(note, { left: x, top: corner < 2 ? y + tall : y, height: tall });
  }

  const on = $derived(!!live && !!shown);
  // The light and the note follow the page: menus open, panels resize and views scroll, so each frame finds the control again.
  $effect(() => {
    if (!on) return;
    // They still show where a dialog closed before they had faded.
    if (!note.matches(':popover-open')) { light.showPopover(); note.showPopover(); }
    let frame = requestAnimationFrame(follow);
    function follow(now: number) {
      frame = requestAnimationFrame(follow);
      lift();
      dock(now, point(now));
    }
    // Escape in the note ends the tutorial, as its close button does.
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') end(); };
    note.addEventListener('keydown', escape);
    return () => { cancelAnimationFrame(frame); note.removeEventListener('keydown', escape); };
  });
  // They fade where they are before they go.
  $effect(() => {
    if (on || !shown) return;
    const timer = setTimeout(() => {
      light.hidePopover(); note.hidePopover();
      aim.clear();
      dim = open = sliding = false; away = true; slid = left = -Infinity; corner = 0; shown = null;
    }, leave);
    return () => clearTimeout(timer);
  });

  /** Puts focus on the first of `controls` that takes it: what is lit may be a plot, which does not. */
  function focus(...controls: (HTMLElement | null | undefined)[]) {
    for (const control of controls) {
      control?.focus({ preventScroll: true });
      if (control && document.activeElement === control) return;
    }
  }
  const workspace = () => stage?.closest('main');
  /** Ends the tutorial, or closes a finished one. Focus goes back to what was lit, or to the workspace. */
  function end() {
    const ended = shown?.kind === 'step', back = [aim.lit, workspace()];
    tutorials.stop();
    focus(...back);
    if (ended) void notices.announce('Tutorial ended.');
  }
  /** The button leaves with its step: focus goes on to the next step's control, or to the workspace. */
  function onward() {
    const next = tutorials.current;
    if (next) focus(marked(next.step.marks).at(-1), workspace());
  }
  function go() {
    if (shown?.kind !== 'step') return;
    asked = true;
    tutorials.pass(shown.step);
    onward();
  }
  function start(next: Tutorial) {
    asked = true;
    void tutorials.start(next).then(onward);
  }
</script>

<div class={['light', { on: on && dim, open, sliding }]} popover="manual" aria-hidden="true" bind:this={light}></div>
<div class={['c-popover', 'note', { away: away || !on, foot: corner < 2 }]} popover="manual" role="group" aria-label="Tutorial" data-positioned bind:this={note}>
  <div class="sheet" bind:this={sheet}>{#if shown}
    {@const { tutorial } = shown}
    <div class="head">
      <small>{tutorial.title}</small>
      <Segments count={tutorial.steps.length} filled={done} current={shown.kind === 'step' ? shown.at : undefined} />
      <IconButton label={shown.kind === 'step' ? 'End tutorial' : 'Close'} icon="close" onclick={end} />
    </div>
    <div class="body" class:turning>
      {#if shown.kind === 'step'}
        {@const { step } = shown}
        {@const { path } = step}
        <div>
          <p class="path">
            <span class="sr-only">Step {shown.at + 1} of {tutorial.steps.length}:</span>
            {#each path as name, index (index)}{#if index}<Icon name="chevron" />{/if}<b class:off={index !== Math.min(hop, path.length - 1)}>{name}</b>{/each}
          </p>
          {#if step.text}<p class="text">{step.text}</p>{/if}
        </div>
        {#if shown.button}<button type="button" class="primary" bind:this={button} onclick={go}>{shown.button}</button>{/if}
      {:else}
        {@const { next } = shown}
        <div class="complete">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle class="pulse" cx="12" cy="12" r="11" />
            <circle class="disc" cx="12" cy="12" r="11" />
            <path class="tick" d="m7 12.5 3.25 3.25L17 9" pathLength="1" />
          </svg>
          <p class="path">{next ? `Next: ${next.title}` : 'All tutorials complete'}</p>
        </div>
        {#if next}
          <button type="button" class="primary" aria-label={`Start ${next.title}`} bind:this={button} onclick={() => start(next)}>Start</button>
        {:else}
          <button type="button" class="primary" bind:this={button} onclick={end}>Done</button>
        {/if}
      {/if}
    </div>
  {/if}</div>
</div>

<style>
  /* The light is a hole in its own shadow, which dims the rest of the page; clicks pass through both. The shadow is the page's own
     text color, thin enough that text under it stays readable: it darkens a light page and hazes a dark one, which black cannot
     dim. With more contrast asked for there is no shadow, only the ring. The hole closes by filling with the shadow's color, and
     its ring closes in on the control as it opens. The ring is that color too, a fine line with a soft edge, where the focus
     ring is the brand's and solid: a lit row and a focused one beside it are not taken for each other. */
  .light {
    --dim: 24%; --line: 1px; --scrim: color-mix(in oklch, var(--color-text-1) var(--dim), transparent);
    position: fixed; inset: auto; margin: 0; padding: 0; border: 0; overflow: visible; background: none; pointer-events: none;
    opacity: 0; border-radius: var(--radius-lg); box-shadow: 0 0 0 100vmax var(--scrim);
  }
  :global(:root[data-theme="dark"]) .light { --dim: 6%; }
  :global(:root[data-contrast="high"]) .light { --dim: 0%; --line: 2px; }
  .light::before, .light::after { content: ''; position: absolute; border-radius: inherit; }
  .light::before { inset: 0; background: var(--scrim); }
  .light::after {
    inset: -16px; opacity: 0;
    box-shadow: 0 0 0 var(--line) var(--color-text-1), 0 0 10px 2px color-mix(in oklch, var(--color-text-1) 40%, transparent);
  }

  .light.on, .light.open::after { opacity: 1; }
  .light.open::before { opacity: 0; }
  .light.open::after { inset: 0; }
  :global(:root[data-motion="full"]) .light { transition: opacity 150ms; }
  :global(:root[data-motion="full"]) .light.sliding { transition: opacity 150ms, left 160ms ease-out, top 160ms ease-out, width 160ms ease-out, height 160ms ease-out; }
  :global(:root[data-motion="full"]) .light::before { transition: opacity 90ms; }
  :global(:root[data-motion="full"]) .light.open::before { transition: opacity 180ms ease-out; }
  :global(:root[data-motion="full"]) .light::after { transition: opacity 90ms, inset 0s 90ms; }
  :global(:root[data-motion="full"]) .light.open::after { transition: opacity 90ms, inset 260ms ease-out; }

  .note { width: min(20rem, 100vw - 24px); overflow: hidden; }
  .note.foot { translate: 0 -100%; }
  /* It takes no taps on its way out, so what it was over can be used at once. */
  .note.away { opacity: 0; pointer-events: none; }
  :global(:root[data-motion="full"]) .note { transition: opacity 120ms, height 120ms ease-out; }
  .sheet { padding: var(--spacing-xs) var(--spacing-xs) var(--spacing-md) var(--spacing-md); }
  .head { display: flex; align-items: center; gap: var(--spacing-md); }
  small { color: var(--color-text-3); font: var(--type-caption); }
  .head :global(.segments) { margin-inline-end: auto; }
  .body { display: grid; grid-template-columns: 1fr auto; align-items: end; gap: var(--spacing-sm); padding-inline-end: var(--spacing-sm); transition: opacity 90ms ease-out; }
  .body.turning { opacity: 0; }
  p { margin: 0; }
  .path { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--spacing-xs); font: var(--type-title); }
  .path :global(svg) { width: 12px; height: 12px; rotate: -90deg; color: var(--color-text-3); }
  b { font-weight: inherit; }
  b.off { color: var(--color-text-3); font-weight: 400; }
  .text { margin-top: var(--spacing-2xs); color: var(--color-text-2); text-wrap: pretty; }

  /* A finished tutorial: a check that fills in and pulses once. */
  .complete { display: flex; align-items: start; gap: var(--spacing-sm); }
  .complete svg { flex: none; width: 24px; height: 24px; overflow: visible; }
  .disc { fill: var(--color-primary); }
  .pulse { fill: none; stroke: var(--color-primary); stroke-width: 1.5; opacity: 0; }
  .tick { fill: none; stroke: var(--color-on-primary); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  :global(:root[data-motion="full"]) .disc { transform-origin: 12px 12px; animation: fill 360ms cubic-bezier(0.16, 1, 0.3, 1) both; }
  :global(:root[data-motion="full"]) .tick { stroke-dasharray: 1; animation: draw 300ms 220ms cubic-bezier(0.16, 1, 0.3, 1) both; }
  :global(:root[data-motion="full"]) .pulse { transform-origin: 12px 12px; animation: pulse 700ms 180ms cubic-bezier(0.16, 1, 0.3, 1) both; }
  @keyframes fill { from { transform: scale(0.5); opacity: 0; } }
  @keyframes draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
  @keyframes pulse { from { transform: scale(1); opacity: 0.5; } to { transform: scale(1.7); opacity: 0; } }

  @media (forced-colors: active) {
    .light { outline: 4px double Highlight; }
    .disc { fill: Highlight; }
    .pulse { stroke: Highlight; }
    .tick { stroke: HighlightText; }
  }
</style>
