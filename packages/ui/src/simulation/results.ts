import { Tiles } from 'latkit';
import type { NetworkFeed, NetworkPage, TileSet } from './results.worker.js';
import { plotDataset } from './plot.js';
import { defaultResultPolicy, validateResultPolicy, type ResultPolicy } from './result-policy.js';

/** What the page asks of a run's results worker, each answered once by its id: its run's port, each feed of it by number, and tiles. */
export type ResultsCommand =
  | { kind: 'open'; port: MessagePort; width: number; policy?: ResultPolicy }
  | { kind: 'follow'; feed: number; request: NetworkFeed }
  | { kind: 'next'; feed: number }
  | { kind: 'stop'; feed: number }
  | { kind: 'tile'; source: number; path: string; set?: TileSet }
  | { kind: 'release'; source: number };
/** Each command, and the last word: the worker lets the run's port go, and ends. */
export type ResultsMessage = (ResultsCommand & { id: number }) | { kind: 'close' };
export interface ResultsReply {
  id: number;
  value?: unknown;
  error?: { name: string; message: string; code?: string; reason?: string; path?: string; steps?: readonly (number | string)[] };
}

/** One live task: starting another stops it, and a stopped task never reports. */
export class Feed {
  #current: AbortController | undefined;
  start(task: (signal: AbortSignal) => Promise<unknown>, failed: (cause: unknown) => void) {
    this.#current?.abort();
    const abort = this.#current = new AbortController();
    void task(abort.signal).catch(cause => { if (!abort.signal.aborted) failed(cause); });
  }
  stop() { this.#current?.abort(); this.#current = undefined; }
}

/** A tile set as the plot reads it: its tiles, and how many rows the run had recorded when they last caught up with it. */
interface TileState { readonly id: number; readonly tiles: Tiles; rows: number }

/** What a run says when its results cannot be read, as when the files this page was built with are gone since it opened. */
const unreadable = "This run's results could not be read. Download the case, then reload the page.";

/** How often the plot catches up with a run still recording: each time, latkit reads again the newest span of every level. */
const catchUpMs = 250;

/**
 * A run's results, read off the main thread in one worker however many views follow them: small commands in, rendering buffers
 * moved out. Each feed pulls a page only once the last is applied, so a hidden or slow view queues nothing.
 */
export class RunResults {
  #worker: Worker;
  #id = 0;
  #feeds = 0;
  #nextSource = 0;
  #pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  #closed: Error | undefined;
  #opened: Promise<unknown>;
  /** Tile sets in order of use, oldest first. */
  #tiles = new Map<string, TileState>();
  /** The set asked for last, which the plot draws. */
  #shown: TileState | undefined;
  /** How many rows the run has recorded, as it last said. */
  #rows = 0;
  /** When the tiles shown last caught up, and the catch-up waiting for its turn. */
  #caught = -Infinity;
  #waiting: ReturnType<typeof setTimeout> | undefined;

  /** Reads the run whose port `port` gives, once it does: `width` columns, a channel each. */
  constructor(port: Promise<MessagePort>, width: number, private policy: ResultPolicy = defaultResultPolicy) {
    validateResultPolicy(policy);
    this.#worker = new Worker(new URL('./results.worker.ts', import.meta.url), { type: 'module' });
    this.#worker.onmessage = ({ data }: MessageEvent<ResultsReply>) => {
      const pending = this.#pending.get(data.id);
      this.#pending.delete(data.id);
      if (data.error) pending?.reject(Object.assign(new Error(data.error.message), data.error)); else pending?.resolve(data.value);
    };
    // A worker that faulted cannot close itself.
    const fault = (error: Error) => { this.close(error); this.#worker.terminate(); };
    this.#worker.onerror = event => { event.preventDefault(); fault(new Error(event.message || unreadable)); };
    this.#worker.onmessageerror = () => fault(new Error('Cannot decode the result worker\'s reply.'));
    this.#opened = port.then(opened => {
      if (this.#closed) { opened.close(); throw this.#closed; }
      return this.#request({ kind: 'open', port: opened, width, policy }, undefined, [opened]);
    });
    // A feed hears why it could not open.
    this.#opened.catch(() => {});
  }
  #request<T>(command: ResultsCommand, signal?: AbortSignal, transfer: Transferable[] = []): Promise<T> {
    if (this.#closed) return Promise.reject(this.#closed);
    if (signal?.aborted) return Promise.reject(signal.reason);
    const id = this.#id++;
    return new Promise((resolve, reject) => {
      const cleanup = () => { this.#pending.delete(id); signal?.removeEventListener('abort', abort); };
      const abort = () => { cleanup(); reject(signal!.reason); };
      this.#pending.set(id, {
        resolve: value => { cleanup(); resolve(value as T); },
        reject: error => { cleanup(); reject(error); },
      });
      signal?.addEventListener('abort', abort, { once: true });
      try { this.#worker.postMessage({ ...command, id } satisfies ResultsMessage, { transfer }); }
      catch (error) { cleanup(); reject(error); }
    });
  }
  /** Reads `request` beside any other feed, and applies each page before asking for the next, until it ends or `signal` aborts. */
  async follow(request: NetworkFeed, signal: AbortSignal, apply: (page: NetworkPage) => void | Promise<void>) {
    await this.#opened;
    signal.throwIfAborted();
    const feed = this.#feeds++;
    try {
      await this.#request({ kind: 'follow', feed, request }, signal);
      while (true) {
        const page = await this.#request<NetworkPage | null>({ kind: 'next', feed }, signal);
        if (!page) return;
        await apply(page);
        signal.throwIfAborted();
      }
    } finally { void this.#request({ kind: 'stop', feed }).catch(() => {}); }
  }
  /**
   * `set`'s time tiles, which latkit fetches through this worker as the plot window needs them. One per set: a set asked for again
   * draws what it fetched, and catches up with what the run recorded since.
   */
  tiles(set: TileSet): Tiles {
    const key = JSON.stringify(set);
    let state = this.#tiles.get(key);
    if (state) {
      this.#tiles.delete(key);
    } else {
      if (this.#tiles.size >= this.policy.recentTileSets) {
        const [oldest, expired] = this.#tiles.entries().next().value!;
        this.#tiles.delete(oldest);
        void this.#request({ kind: 'release', source: expired.id }).catch(() => {});
      }
      const id = this.#nextSource++;
      let description: TileSet | undefined = set;
      const fetch = async (url: string) => {
        await this.#opened;
        const current = () => {
          if (this.#tiles.get(key)?.id !== id) throw new DOMException('Plot replaced.', 'AbortError');
        };
        current();
        // Messages arrive in order. Only the first file carries the column list.
        const file = this.#request<Uint8Array>({ kind: 'tile', source: id, path: url.slice(url.indexOf('/') + 1),
          ...description && { set: description } });
        description = undefined;
        try { return await file; }
        finally { current(); }
      };
      state = { id, tiles: new Tiles(plotDataset, `plot:${id}/frames.json`, { fetch }), rows: this.#rows };
    }
    this.#tiles.set(key, state);
    this.#shown = state;
    this.#catchUp();
    return state.tiles;
  }
  /** The run has recorded `rows`: the tiles shown fetch what they lack of them. */
  recorded(rows: number) {
    this.#rows = rows;
    this.#catchUp();
  }
  /**
   * Refreshes the tiles shown when the run has recorded rows since they last caught up, once a turn: rows recorded meanwhile wait
   * for the next, and the last rows always land.
   */
  #catchUp() {
    const shown = this.#shown;
    if (!shown || shown.rows >= this.#rows || this.#waiting !== undefined) return;
    const wait = this.#caught + catchUpMs - performance.now();
    if (wait > 0) {
      this.#waiting = setTimeout(() => { this.#waiting = undefined; this.#catchUp(); }, wait);
      return;
    }
    this.#caught = performance.now();
    shown.rows = this.#rows;
    shown.tiles.refresh();
  }
  /** Ends every feed; the worker lets the run's port go, then ends itself. */
  close(error: Error = new DOMException('The result worker closed.', 'AbortError')) {
    if (this.#closed) return;
    this.#closed = error;
    clearTimeout(this.#waiting);
    this.#worker.postMessage({ kind: 'close' } satisfies ResultsMessage);
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
    this.#tiles.clear();
    this.#shown = undefined;
  }
}
