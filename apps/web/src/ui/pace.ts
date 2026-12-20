const turn = new MessageChannel();
let waiting: (() => void)[] = [];
turn.port1.onmessage = () => {
  const resumed = waiting;
  waiting = [];
  for (const resume of resumed) resume();
};

/**
 * Yield between bounded batches: input and the frames that fall due are handled, and the work goes on in the next task instead
 * of waiting for a frame, whether or not the page is shown.
 */
export class Pace {
  #spent = 0;
  spend(work: () => void) {
    const started = performance.now();
    work();
    this.#spent += performance.now() - started;
  }
  async ready(signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.#spent < 4) return;
    await new Promise<void>(resolve => { waiting.push(resolve); turn.port2.postMessage(null); });
    this.#spent = 0;
    signal.throwIfAborted();
  }
}
