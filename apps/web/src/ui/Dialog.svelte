<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import Toasts from './Toasts.svelte';
  import Icon from './Icon.svelte';
  import { observeViewport, viewportBounds } from './viewport.js';

  let { label, closeLabel = 'Close', compact = false, beside = false, busy = false, back, onclose, children, footer, leading, titleControls }: {
    label: string; closeLabel?: string; compact?: boolean; beside?: boolean;
    /** While busy, a press outside the dialog leaves it open; Esc and Close still ask `onclose`. */
    busy?: boolean;
    back?: { label: string; run(): void } | undefined;
    onclose: () => void; children: Snippet; footer?: Snippet | undefined; leading?: Snippet;
    /** Controls beside the title, before the close button. */
    titleControls?: Snippet | undefined;
  } = $props();
  const heading = $props.id();
  let backdropPress = false;
  let ready = $state(false);

  function mount(modal: HTMLDialogElement) {
    const opener = document.activeElement;
    // On iPad the keyboard can shrink/pan the visual viewport without changing dvh.
    // Keep every dialog within the visible area, including after keyboard dismissal.
    function fitViewport() {
      const viewport = viewportBounds();
      modal.style.setProperty('--dialog-viewport-width', viewport.width + 'px');
      modal.style.setProperty('--dialog-viewport-height', viewport.height + 'px');
      modal.style.setProperty('--dialog-viewport-top', viewport.top + 'px');
      modal.style.setProperty('--dialog-viewport-left', viewport.left + 'px');
    }
    fitViewport();
    const unobserve = observeViewport(fitViewport);
    // A browser closes a dialog itself where it lets Escape be refused only once. It is asked as Close asks, and shows again
    // if that keeps it open, so what is on screen is what the workspace holds.
    let removed = false;
    modal.addEventListener('close', async () => {
      if (removed) return;
      dismiss();
      await tick();
      if (!removed) modal.showModal();
    });
    modal.showModal();
    ready = true;
    return () => {
      removed = true;
      unobserve();
      modal.close();
      // Svelte can remove the dialog before cleanup, bypassing native focus restoration.
      if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }

  function dismiss() {
    if (back && !busy) back.run();
    else onclose();
  }

  function outside(event: MouseEvent | PointerEvent) {
    if (event.target !== event.currentTarget) return false;
    const bounds = (event.currentTarget as HTMLDialogElement).getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom;
  }
</script>

<dialog aria-labelledby={heading} class={{ compact, beside }} {@attach mount}
  oncancel={event => { if (event.cancelable) { event.preventDefault(); dismiss(); } }}
  onpointerdown={event => { backdropPress = outside(event); }}
  onpointercancel={() => { backdropPress = false; }}
  onclick={event => {
    if (!busy && backdropPress && outside(event)) onclose();
    backdropPress = false;
  }}>
  <header>
    {#if back}
      <button type="button" class="c-icon-btn dialog-back" aria-label={back.label} title={back.label}
        disabled={busy} onclick={back.run} {@attach node => { node.focus({ preventScroll: true }); }}><Icon name="previous" /></button>
    {/if}
    <h2 id={heading} class={{ fill: !titleControls }}>{label}</h2>
    {#if titleControls}<div class="title-controls">{@render titleControls()}</div>{/if}
    <button type="button" class="c-icon-btn" aria-label={closeLabel} title={closeLabel} onclick={onclose}><Icon name="close" /></button>
  </header>
  <div class="dialog-content">
    <div class="dialog-body">{@render children()}</div>
  </div>
  {#if footer || leading}<footer>{#if leading}<div class="footer-leading">{@render leading()}</div>{/if}{@render footer?.()}</footer>{/if}
  {#if ready}<Toasts />{/if}
</dialog>

<style>
  dialog {
    --dialog-width: calc(var(--dialog-viewport-width, 100vw) - 32px - var(--safe-left) - var(--safe-right));
    --dialog-height: calc(var(--dialog-viewport-height, 100dvh) - 32px - var(--safe-top) - var(--safe-bottom));
    position: fixed;
    inset: var(--dialog-viewport-top, 0px)
      calc(100% - var(--dialog-viewport-left, 0px) - var(--dialog-viewport-width, 100vw))
      calc(100% - var(--dialog-viewport-top, 0px) - var(--dialog-viewport-height, 100dvh))
      var(--dialog-viewport-left, 0px);
    inline-size: min(var(--dialog-max-width, 56rem), var(--dialog-width));
    block-size: min(var(--dialog-max-height, 38rem), var(--dialog-height));
    max-inline-size: none; max-block-size: none; margin: auto; padding: 0; overflow: hidden;
    border: 1px solid var(--color-border); border-radius: var(--radius-lg);
    background: var(--color-surface-1); color: var(--color-text-1); box-shadow: var(--shadow-overlay);
  }
  dialog[open] { display: flex; flex-direction: column; }
  dialog.compact { inline-size: min(28rem, var(--dialog-width)); block-size: fit-content; max-block-size: var(--dialog-height); }
  dialog::backdrop { background: rgb(0 0 0 / 0.55); }
  dialog.beside { block-size: fit-content; max-block-size: var(--dialog-height); }
  dialog.beside::backdrop { background: transparent; }
  @media (min-width: 768px) {
    dialog.beside { margin-inline-start: calc(var(--safe-left) + 16px); }
  }
  header { display: flex; flex-wrap: wrap; align-items: center; flex-shrink: 0; min-height: var(--control-height); padding-inline-start: var(--spacing-md); border-bottom: 1px solid var(--color-border); }
  h2 { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fill { flex: 1; }
  header > .dialog-back { margin-inline: calc(-1 * var(--spacing-sm)) var(--spacing-xs); }
  .title-controls { display: flex; flex: 1; align-items: center; min-width: 0; margin-inline-start: var(--spacing-md); }
  footer { position: relative; display: flex; flex-wrap: wrap; flex-shrink: 0; align-items: center; justify-content: flex-end; gap: var(--spacing-sm); padding: var(--spacing-sm) var(--spacing-md); border-top: 1px solid var(--color-border); background: var(--color-surface-2); }
  footer :global(button:not(.c-icon-btn):not(.primary)) { border-color: var(--color-border); background: var(--color-surface-1); }
  footer :global(button:not(.c-icon-btn):not(.primary):hover:not(:disabled)) { background: var(--color-row-hover); }
  footer :global(.primary) { min-width: 64px; }
  .footer-leading { min-width: 0; max-width: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-sm); margin-inline-end: auto; }
  .dialog-content { position: relative; display: flex; flex: 1 1 auto; min-width: 0; min-height: 0; }
  .dialog-body { display: flex; flex: 1 1 auto; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; flex-direction: column; }
  .dialog-body :global(.dialog-form) { display: flex; flex: 1; min-height: 0; max-width: none; }
  @media (max-width: 767px) {
    dialog:not(.compact, .beside) { inline-size: var(--dialog-viewport-width, 100vw); block-size: var(--dialog-viewport-height, 100dvh); margin: 0; padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left); border: 0; border-radius: 0; }
    header > button { margin-inline-start: auto; }
    .title-controls { overflow-x: auto; }
  }
  @media (forced-colors: active) { dialog { border: 2px solid CanvasText; } }
</style>
