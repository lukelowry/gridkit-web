import { onDestroy, tick } from 'svelte';

/** Opens a case from a row of a dialog. Closed while the case downloads, the dialog opens nothing later. */
export class RowOpener<Row> {
  /** The row whose case is opening. */
  row = $state.raw<Row | null>(null);
  readonly #request = new AbortController();

  constructor() { onDestroy(() => this.#request.abort()); }

  async open(row: Row, open: (signal: AbortSignal) => Promise<unknown>) {
    const trigger = document.activeElement;
    this.row = row;
    try { await open(this.#request.signal); }
    finally {
      this.row = null;
      await tick();
      // A row gives up focus while its case opens: where the case did not open, it takes focus back.
      if (trigger instanceof HTMLElement && trigger.isConnected &&
        (document.activeElement === document.body || document.activeElement instanceof HTMLDialogElement)) trigger.focus({ preventScroll: true });
    }
  }
}
