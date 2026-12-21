<script lang="ts">
  import { untrack } from 'svelte';
  import type { Tutorial } from 'workspace';
  import { getWorkspace } from '../context.js';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import Segments from '../ui/Segments.svelte';
  import { controlsFor } from '../ui/tutorial.js';
  import { viewportBounds } from '../ui/viewport.js';

  /** The area the views share: the note keeps to its corners. */
  let { stage }: { stage: HTMLElement | undefined } = $props();
  const workspace = getWorkspace(), { tutorials } = workspace;
  /** The view a step's control is in: its own, or for one in the header or the dock, whichever shows. */
  const viewOf = (step: Tutorial['steps'][number]) => 'view' in step ? step.view : workspace.view;
  // A dialog leaves the page under it inert: the tutorial waits for it to close.
  const live = $derived(workspace.interactive ? tutorials.current ?? tutorials.finished : null);
  /** The step the note shows and the light is on, or the tutorial just finished. It trails `live`, so a step's result shows first. */
  let shown = $state.raw<typeof live>(null);
  /** How far along the step's path the control to use now is. */
  let hop = $state(0);
  /** While the note's words change. */
  let turning = $state(false);
  let light: HTMLDivElement, note: HTMLDivElement, sheet: HTMLDivElement;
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
      void workspace.notices.announce('text' in step ? path + ' ' + step.text : path);
    } else if (shown) void workspace.notices.announce(`${shown.tutorial.title}: tutorial complete.`);
  });
  /** The note's own button, on a step that has one and on a finished tutorial. */
  let button = $state<HTMLButtonElement>();
  // It is the last control on the page, far from where the step before left focus: focus goes to it, unless a field is being filled in.
  $effect(() => { if (!document.activeElement?.matches('input, textarea, select')) button?.focus({ preventScroll: true }); });

  /** How far the light reaches past its control, and the note stands from the stage's edges and from what it keeps clear of. */
  const reach = 3, gap = 12;
  /**
   * How long a step's light stays through a moment without its control, as a menu closes or a view loads; how long before a
   * control that is not the next along the step's path takes it, as a run's plot does from its button or a menu's row from its
   * choice; and how near a control is for the light to slide to it.
   */
  const grace = 800, patience = 400, near = 200;
  type Box = { x: number; y: number; w: number; h: number };
  let lit: HTMLElement | null = null, litAt: HTMLElement | null = null, litFor: typeof shown = null, box: Box | null = null, sliding = false;
  /** The control the light would be on, since when, and whether its hole is closing to go there. */
  let wanted: HTMLElement | null = null, wantedAt = 0, leaving = false;
  /**
   * How closed the light's hole is, how much of its ring shows and how far out the ring stands, how much of the light and the
   * note shows, and how tall the note is: each eases to where it should be.
   */
  let shut = 1, ring = 0, out = 0, glow = 0, ink = 0, tall = 0, corner = 0;
  /** The menus and messages open over the page as of the last frame. */
  let over: HTMLElement[] = [];

  const boxOf = (node: HTMLElement | null): Box | null => {
    if (!node?.isConnected || !node.checkVisibility()) return null;
    const { x, y, width: w, height: h } = node.getBoundingClientRect();
    return { x, y, w, h };
  };
  const meet = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const sides = ['x', 'y', 'w', 'h'] as const;
  const write = (node: HTMLElement, key: string, value: string) => { if (node.style.getPropertyValue(key) !== value) node.style.setProperty(key, value); };

  // The light and the note follow the page: menus open, panels resize and views scroll, so each frame finds the control again.
  const running = $derived(!!live || !!shown);
  $effect(() => {
    if (!running) return;
    let frame = requestAnimationFrame(follow), last = performance.now();
    function follow(now: number) {
      frame = requestAnimationFrame(follow);
      const dt = Math.min(now - last, 50), on = !!live && !!shown;
      last = now;
      const still = document.documentElement.dataset.motion === 'reduce';
      const ease = (value: number, goal: number, tau: number) =>
        Math.abs(goal - value) < 0.01 ? goal : value + (goal - value) * (1 - Math.exp(-dt / tau));
      if (on && !note.matches(':popover-open')) { light.showPopover(); note.showPopover(); }

      // The control to use now: the last of the step's own, else the way back to the view they are in. A finished tutorial has
      // none. A step passed holds the light until the note's words leave, and the light is on the next step's control when its
      // words arrive.
      const step = on ? turning ? live : shown : null, own = step?.kind === 'step' && live === step ? controlsFor(step.step.target) : [];
      let control = leaving ? wanted : lit;
      if (step?.kind !== 'step') control = null;
      else if (live === step) control = own.at(-1) ?? (workspace.view === viewOf(step.step) ? null : controlsFor(viewOf(step.step)).at(-1) ?? null);
      if (control !== wanted) { wanted = control; wantedAt = now; }
      // To a control nearby the light slides; to one farther its hole closes here and opens there. It goes at once to a new
      // step's control and to the next along a path, and waits out anything else, which a moment later may not be so.
      if (!leaving && control !== lit) {
        const to = boxOf(control), from = lit ? own.indexOf(lit) : -1;
        const due = !lit || litFor !== step || from >= 0 && own.indexOf(control!) > from || now - wantedAt >= (control ? patience : grace);
        const slides = !still && box && to && Math.hypot(to.x + to.w / 2 - box.x - box.w / 2, to.y + to.h / 2 - box.y - box.h / 2) < near;
        if (due && slides) { lit = control; sliding = true; } else leaving = due;
      }
      // Where the hole opens its ring closes in on the control from outside it, which is what the eye catches.
      if (leaving && (shut > 0.9 || !box)) { leaving = sliding = false; lit = wanted; box = boxOf(lit); out = still ? 0 : 16; }
      if (lit !== litAt) {
        litAt = lit; litFor = step; hop = Math.max(0, own.indexOf(lit!));
        lit?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      const at = leaving ? null : boxOf(lit);
      if (at && box) {
        if (sliding) {
          for (const side of sides) box[side] = ease(box[side], at[side], 45);
          sliding = sides.some(side => box![side] !== at[side]);
        } else box = at;
      }
      shut = ease(shut, at ? 0 : 1, at ? 60 : 30);
      ring = ease(ring, at ? 1 : 0, 30);
      if (at) out = ease(out, 0, 85);
      glow = ease(glow, on && (lit || wanted) ? 1 : 0, 60);

      const page = viewportBounds();
      if (box) {
        const left = Math.max(page.left + 2, box.x - reach), top = Math.max(page.top + 2, box.y - reach);
        write(light, 'left', Math.round(left) + 'px'); write(light, 'top', Math.round(top) + 'px');
        write(light, 'width', Math.round(Math.min(page.right - 2, box.x + box.w + reach) - left) + 'px');
        write(light, 'height', Math.round(Math.min(page.bottom - 2, box.y + box.h + reach) - top) + 'px');
      }
      write(light, '--shut', String(shut)); write(light, '--ring', String(ring)); write(light, '--out', out + 'px');
      write(light, 'opacity', String(glow));

      // The note keeps the corner it is in until another covers less of what has to show: the lit control first, then the middle
      // of what holds focus, then a menu or a message. Where no corner is clear, as with a menu open on a phone, it still leaves
      // the lit control. It takes no taps on its way out, so what it was over can be used at once. A stage too narrow for two
      // notes side by side has one corner at the top and one at the foot: the note never shuffles sideways.
      const natural = sheet.offsetHeight + note.offsetHeight - note.clientHeight;
      tall = still || !tall || !ink ? natural : ease(tall, natural, 40);
      const wide = note.offsetWidth, area = stage?.getBoundingClientRect() ?? page;
      const x0 = Math.max(page.left, area.left) + gap, far = Math.min(page.right, area.right) - gap - wide, x1 = far - x0 < wide ? x0 : far;
      const y0 = Math.max(page.top, area.top) + gap, y1 = Math.min(page.bottom, area.bottom) - gap - tall;
      const spots = [[x0, y1], [x1, y1], [x0, y0], [x1, y0]] as const;
      const around = box && lit ? { x: box.x - gap, y: box.y - gap, w: box.w + 2 * gap, h: box.h + 2 * gap } : null;
      const focus = document.activeElement;
      const held = focus instanceof HTMLElement && focus !== document.body && !note.contains(focus) ? boxOf(focus) : null;
      const middle = held && { x: held.x + held.w / 2, y: held.y + held.h / 2, w: 0, h: 0 };
      const open = [...document.querySelectorAll<HTMLElement>(':popover-open')].filter(layer => layer !== light && layer !== note);
      // Over a menu in the frame it opens, before it is drawn undimmed: its rows are controls too.
      if (on && open.some(layer => layer.popover === 'auto' && !over.includes(layer))) {
        light.hidePopover(); note.hidePopover(); light.showPopover(); note.showPopover();
      }
      over = open;
      const layers = open.map(boxOf);
      const costs = spots.map(([x, y]) => {
        const under = (other: Box | null) => !!other && meet({ x, y, w: wide, h: tall }, other);
        return (under(around) ? 4 : 0) + (under(middle) ? 2 : 0) + (layers.some(under) ? 1 : 0);
      });
      const least = Math.min(...costs), want = costs[corner] === least ? corner : costs.indexOf(least);
      if (want !== corner && !ink) corner = want;
      ink = ease(ink, on && want === corner ? 1 : 0, 45);
      const [x, y] = spots[corner]!;
      write(note, 'left', Math.round(Math.max(page.left + gap, x)) + 'px'); write(note, 'top', Math.round(Math.max(page.top + gap, y)) + 'px');
      write(note, 'height', Math.round(tall) + 'px'); write(note, 'opacity', String(ink));
      write(note, 'pointer-events', want === corner ? '' : 'none');
      note.dataset.positioned = '';

      if (!on && !glow && !ink) {
        light.hidePopover(); note.hidePopover();
        lit = litAt = litFor = wanted = box = null; leaving = false; shut = 1; ring = out = tall = corner = 0;
        if (!live) shown = null;
      }
    }
    // Escape in the note ends the tutorial, as its close button does.
    const leave = (event: KeyboardEvent) => { if (event.key === 'Escape') end(); };
    note.addEventListener('keydown', leave);
    return () => { cancelAnimationFrame(frame); note.removeEventListener('keydown', leave); };
  });

  /** Puts focus on the first of `controls` that takes it: what is lit may be a plot, which does not. */
  function focus(...controls: (HTMLElement | null | undefined)[]) {
    for (const control of controls) {
      control?.focus({ preventScroll: true });
      if (control && document.activeElement === control) return;
    }
  }
  /** Ends the tutorial, or closes a finished one. Focus goes back to what was lit, or to the view's button. */
  function end() {
    const ended = shown?.kind === 'step', back = [lit, controlsFor(shown?.kind === 'step' ? viewOf(shown.step) : workspace.view).at(-1)];
    tutorials.stop();
    focus(...back);
    if (ended) void workspace.notices.announce('Tutorial ended.');
  }
  function go() {
    if (shown?.kind !== 'step') return;
    asked = true;
    tutorials.pass(shown.step.target);
    // The button leaves with its step: focus goes on to the next step's control, or to its view's.
    const next = tutorials.current;
    if (next) focus(controlsFor(next.step.target).at(-1), controlsFor(viewOf(next.step)).at(-1));
  }
  function start(next: Tutorial) {
    asked = true;
    void workspace.startTutorial(next.id);
  }
</script>

<div class="light" popover="manual" aria-hidden="true" bind:this={light}></div>
<div class="c-popover note" popover="manual" role="group" aria-label="Tutorial" bind:this={note}>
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
        <div>
          <p class="path">
            <span class="sr-only">Step {shown.at + 1} of {tutorial.steps.length}:</span>
            {#each step.path as name, index (index)}{#if index}<Icon name="chevron" />{/if}<b class:off={index !== Math.min(hop, step.path.length - 1)}>{name}</b>{/each}
          </p>
            {#if 'text' in step}<p class="text">{step.text}</p>{/if}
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
    --dim: 24%; --line: 1px; --scrim: color-mix(in oklch, var(--color-text-1) var(--dim), transparent); --shut: 1; --ring: 0; --out: 0px;
    position: fixed; inset: auto; margin: 0; padding: 0; border: 0; overflow: visible; background: none; pointer-events: none;
    opacity: 0; border-radius: var(--radius-lg); box-shadow: 0 0 0 100vmax var(--scrim);
  }
  :global(:root[data-theme="dark"]) .light { --dim: 6%; }
  :global(:root[data-contrast="high"]) .light { --dim: 0%; --line: 2px; }
  .light::before, .light::after { content: ''; position: absolute; border-radius: inherit; }
  .light::before { inset: 0; background: var(--scrim); opacity: var(--shut); }
  .light::after {
    inset: calc(-1 * var(--out)); opacity: var(--ring);
    box-shadow: 0 0 0 var(--line) var(--color-text-1), 0 0 10px 2px color-mix(in oklch, var(--color-text-1) 40%, transparent);
  }

  .note { width: min(20rem, 100vw - 24px); overflow: hidden; }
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
