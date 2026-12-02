import { Patch } from 'latkit';
import { isTerminal, openReader, type ResultReader, type Revision } from '@gridkit/solver';
import type { Affine, Basis } from '../domain/measure.js';
import type { ResultsCommand, ResultsMessage, ResultsReply } from './results.js';
import type { NetworkPlan } from './recording-plan.js';
import { plotDataset, type PlotGroup } from './plot.js';
import { defaultResultPolicy, validateResultPolicy, type ResultPolicy } from './result-policy.js';
import { planesOf, readEntries, readShifts } from './result-tiles.js';
import { bandTiles } from './band-tiles.js';

/** How often a feed that has caught up asks for more. */
const interval = 1000 / 30;

/** What the network draws, from the start, with reads and transfers bounded independently of its width. */
export interface NetworkFeed {
  readonly plan: NetworkPlan;
  /** Every Nth row, where the whole run would not fit. */
  readonly every: number;
  readonly maxBytes: number;
}
/** What a plot's time tiles hold: `columns`, measured as `basis` from `reference`. */
export interface TileSet {
  readonly columns: readonly string[];
  /** Each column's color, by index in the plot's palette; by its place without one. */
  readonly series?: readonly number[];
  /** Bands to draw in place of the columns: each group's least, mean and greatest at each sample. */
  readonly groups?: readonly PlotGroup[];
  readonly basis: Basis;
  readonly reference: number | null;
}
export interface NetworkPage extends Revision {
  bytes: Uint8Array;
  /** Byte offset and total size of this fragment's LATK patch. */
  offset: number;
  length: number;
  begin: boolean;
  reset: boolean;
  complete: boolean;
}

function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, interval);
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** A complete patch can exceed a packet when one field is wide; its byte fragments never do. */
function* networkFragments(bytes: Uint8Array, revision: Revision, maxBytes: number,
  flags: Pick<NetworkPage, 'begin' | 'reset' | 'complete'>): Generator<NetworkPage> {
  const length = bytes.length;
  for (let offset = 0; offset < length; offset += maxBytes) yield { ...revision, ...flags,
    begin: flags.begin && offset === 0, reset: flags.reset && offset === 0,
    complete: flags.complete && offset + maxBytes >= length,
    bytes: length <= maxBytes ? bytes : bytes.slice(offset, offset + maxBytes), offset, length };
}

/** Shards read the same immutable sample indices, even while the recording grows between reads. */
export async function* networkPages(reader: ResultReader, { plan, every, maxBytes }: NetworkFeed, signal: AbortSignal): AsyncGenerator<NetworkPage> {
  const maxColumns = Math.floor(maxBytes / 8) - 1;
  if (maxColumns < 1 || maxBytes > 8 * 1024 * 1024) throw new RangeError('Invalid network packet budget.');
  const fields = plan.tables.flatMap(table => table.fields.map(field => {
    const shards = [];
    for (let offset = 0; offset < field.entries.length; offset += maxColumns) {
      const entries = field.entries.slice(offset, offset + maxColumns);
      shards.push({ entries, columns: entries.map(entry => plan.columns[entry.column]!) });
    }
    const dense = field.entries.length === table.ids.length && field.entries.every((entry, index) => entry.row === index);
    return { table, field, shards, dense };
  }));
  if (!fields.length) return;
  const firstColumns = fields[0]!.shards[0]!.columns;
  const width = fields.reduce((largest, { shards }) => Math.max(largest, shards[0]!.columns.length), 0);
  const count = Math.max(1, Math.min(4096, Math.floor(maxBytes / plan.bytesPerFrame), Math.floor(maxBytes / (8 * (width + 1)))));
  let from = 0;
  while (true) {
    signal.throwIfAborted();
    const { rows, state, range, samples } = await reader.rows({ columns: firstColumns,
      from, every, count, wait: true, maxBytes }, signal);
    if (samples.times.length) {
      const revision = { rows, state, range }, reset = from === 0;
      let begin = true;
      if (reset) for (const table of plan.tables) {
        const empty = new Patch('simulation').axis('Time', 's').replace(table.name, [], {}).toBytes();
        yield* networkFragments(empty, revision, maxBytes, { begin, reset: begin, complete: false });
        begin = false;
        for (let offset = 0; offset < table.ids.length; offset += 8192) {
          const ids = table.ids.slice(offset, offset + 8192);
          yield* networkFragments(new Patch('simulation').set(table.name, ids, {}).toBytes(), revision, maxBytes,
            { begin: false, reset: false, complete: false });
        }
      }
      for (let index = 0; index < fields.length; index++) {
        const { table, field, shards, dense } = fields[index]!, values = new Float32Array(samples.times.length * table.ids.length);
        if (!dense) values.fill(NaN);
        for (const { entries, columns } of shards) {
          const block = columns === firstColumns ? samples : (await reader.rows({ columns,
            from: samples.first, every, count: samples.times.length, maxBytes }, signal)).samples;
          if (block.first !== samples.first || block.times.length !== samples.times.length ||
            (block !== samples && block.times.some((at, i) => at !== samples.times[i])) || block.values.length !== block.times.length * columns.length)
            throw new Error('The recording changed its committed sample rows.');
          if (dense && shards.length === 1) values.set(block.values);
          else entries.forEach(({ row }, column) => {
            for (let i = 0; i < block.times.length; i++) values[i * table.ids.length + row] = block.values[i * columns.length + column]!;
          });
        }
        const patch = new Patch('simulation').frames(table.name, field.name,
          { first: samples.first / every, at: samples.times, values });
        yield* networkFragments(patch.toBytes(), revision, maxBytes, { begin, reset: false, complete: index === fields.length - 1 });
        begin = false;
      }
      from = samples.first + samples.times.length * every;
    }
    if (from >= rows) {
      if (isTerminal(state)) return;
      await pause(signal);
    }
  }
}

/**
 * Entries a span of time tiles holds: a multiple of 8, near 1 MiB of the run's rows, which the solver reads whole for any columns.
 * latkit fetches the last span of each level below the one it draws again with every refresh, so a span stays small however few
 * series the plot shows; its Float32 values are fewer still.
 */
const chunkOf = (width: number, bytes: number) => Math.min(2 ** 20, Math.max(8, Math.floor(bytes / (8 * Math.max(1, width)) / 8) * 8));

/** Serves a plot's manifest, base dataset and sample spans until the page releases the set. */
function tileSource(reader: ResultReader, set: TileSet, chunk: number, policy: ResultPolicy) {
  if (set.groups) return bandTiles(reader, set, chunk, policy);
  const { columns, series } = set;
  const abort = new AbortController(), { signal } = abort;
  let shifts: Promise<Affine[]> | undefined;
  const read = async (path: string) => {
    if (path === 'frames.json') {
      const { rows } = await reader.rows({ columns: columns.slice(0, 1), count: 1, maxBytes: 16 }, signal);
      let levels = 0;
      while (8 ** (levels + 1) <= rows) levels++;
      return new TextEncoder().encode(JSON.stringify({ data: 'base.latk', chunk, url: '{level}/{index}.latk',
        frames: [{ table: 'Trace', field: 'value', levels, frames: [0, rows] }] }));
    }
    if (path === 'base.latk')
      return new Patch(plotDataset).axis('Time', 's').replace('Trace', columns, { series: Float32Array.from(series ?? columns.map((_, i) => i)) }).toBytes();
    const [level, index] = path.slice(0, -'.latk'.length).split('/').map(Number) as [number, number];
    if (set.basis !== 'value') {
      shifts ??= readShifts(reader, set, policy.packetBytes, signal).catch(cause => { shifts = undefined; throw cause; });
    }
    const patch = new Patch(plotDataset), measures = await shifts;
    let values: Float32Array | undefined;
    for await (const part of readEntries(reader, columns, level, index * chunk, chunk, policy.packetBytes, signal)) {
      const { block, width, offset } = part;
      const times = block.kind === 'samples' ? block.times : block.starts;
      const planes = planesOf(block), stride = times.length * columns.length;
      values ??= new Float32Array(stride * planes.length);
      planes.forEach((plane, side) => {
        if (!measures && width === columns.length) values!.set(plane, side * stride);
        else for (let i = 0; i < plane.length; i++) {
          const col = offset + i % width, change = measures?.[col], raw = plane[i]!;
          values![side * stride + Math.floor(i / width) * columns.length + col] = change ? (raw - change.offset) * change.scale : raw;
        }
      });
      if (part.last) {
        const at = block.kind === 'samples' ? times : Float64Array.from({ length: times.length * 2 }, (_, i) =>
          i % 2 ? block.ends[i >> 1]! : times[i >> 1]!);
        patch.frames('Trace', 'value', { level, first: part.first, at, values });
        values = undefined;
      }
    }
    return patch.toBytes();
  };
  return { read, close: () => abort.abort() };
}

/**
 * What a run's results worker serves: one reader of the run, each feed of it a page at a time, as each is asked, and the plot's
 * time tiles a file at a time.
 */
export class ResultHost {
  #reader: ResultReader | undefined;
  /** Entries a span of the open run's time tiles holds, set as it opens. */
  #chunk = 0;
  #policy = defaultResultPolicy;
  #feeds = new Map<number, { pages: AsyncGenerator<NetworkPage>; abort: AbortController }>();
  #tiles = new Map<number, ReturnType<typeof tileSource>>();
  constructor(private open: (port: MessagePort) => ResultReader) {}
  async handle(command: ResultsCommand): Promise<NetworkPage | Uint8Array | null> {
    switch (command.kind) {
      case 'open':
        this.close();
        this.#reader = this.open(command.port);
        this.#policy = validateResultPolicy(command.policy ?? defaultResultPolicy);
        this.#chunk = chunkOf(command.width, this.#policy.targetTileBytes);
        return null;
      case 'follow': {
        this.#stop(command.feed);
        if (!this.#reader) throw new Error('No results to read.');
        const abort = new AbortController();
        this.#feeds.set(command.feed, { abort, pages: networkPages(this.#reader, command.request, abort.signal) });
        return null;
      }
      case 'tile': {
        const reader = this.#reader;
        if (!reader) throw new Error('No results to read.');
        if (command.set) {
          this.#tiles.get(command.source)?.close();
          this.#tiles.set(command.source, tileSource(reader, command.set, this.#chunk, this.#policy));
        }
        const read = this.#tiles.get(command.source);
        if (!read) throw new DOMException('Plot replaced.', 'AbortError');
        return read.read(command.path);
      }
      case 'release':
        this.#tiles.get(command.source)?.close();
        this.#tiles.delete(command.source);
        return null;
      case 'next': {
        const feed = this.#feeds.get(command.feed);
        if (!feed) throw new Error('No result feed.');
        const next = await feed.pages.next();
        return next.done ? null : next.value;
      }
      case 'stop':
        this.#stop(command.feed);
        return null;
    }
  }
  #stop(id: number) {
    const feed = this.#feeds.get(id);
    if (!feed) return;
    this.#feeds.delete(id);
    feed.abort.abort();
    void feed.pages.return(undefined).catch(() => {});
  }
  /** Stops every feed, and lets the run's port go. */
  close() {
    for (const id of [...this.#feeds.keys()]) this.#stop(id);
    for (const tiles of this.#tiles.values()) tiles.close();
    this.#tiles.clear();
    this.#reader?.close();
    this.#reader = undefined;
  }
}
/** The buffers a reply gives up, moved to the main thread rather than copied. */
export const transferOf = (value: NetworkPage | Uint8Array | null) =>
  (!value ? [] : value instanceof Uint8Array ? [value.buffer] : [value.bytes.buffer]).filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);

// Inside the worker: commands in order, each answered once; closing lets the run's port go before the worker ends.
if ('WorkerGlobalScope' in globalThis) {
  const host = new ResultHost(openReader);
  self.onmessage = async ({ data }: MessageEvent<ResultsMessage>) => {
    if (data.kind === 'close') { host.close(); self.close(); return; }
    try {
      const value = await host.handle(data);
      self.postMessage({ id: data.id, value } satisfies ResultsReply, { transfer: transferOf(value) });
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      self.postMessage({ id: data.id, error: { name: error.name, message: error.message,
        ...('reason' in error && typeof error.reason === 'string' && { reason: error.reason }),
        ...('path' in error && typeof error.path === 'string' && { path: error.path }),
        ...('steps' in error && Array.isArray(error.steps) && { steps: error.steps }),
        ...('code' in error && typeof error.code === 'string' && { code: error.code }) } } satisfies ResultsReply);
    }
  };
}
