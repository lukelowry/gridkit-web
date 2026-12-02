import { Data, Patch, TileWriter, load } from 'latkit';
import type { ResultReader } from '@gridkit/solver';
import type { Affine } from '../domain/measure.js';
import { plotDataset } from './plot.js';
import type { ResultPolicy } from './result-policy.js';
import { readEntries, readShifts } from './result-tiles.js';
import type { TileSet } from './results.worker.js';

const names = ['least', 'greatest', 'mean'] as const;
type Field = typeof names[number];
type Group = NonNullable<TileSet['groups']>[number];

function groupsOf(columns: readonly string[], groups: readonly Group[]) {
  const byColumn = new Map<string, number>(), ids = new Set<string>();
  for (const [index, group] of groups.entries()) {
    if (ids.has(group.id) || !group.columns.length) throw new Error('Band groups need distinct identities and at least one channel.');
    ids.add(group.id);
    for (const column of group.columns) {
      if (byColumn.has(column)) throw new Error('A channel belongs to more than one band group.');
      byColumn.set(column, index);
    }
  }
  if (byColumn.size !== columns.length) throw new Error('Band groups must cover the selected channels.');
  return columns.map(column => {
    const index = byColumn.get(column);
    if (index === undefined) throw new Error(`No band group for ${column}.`);
    return index;
  });
}

/** Aggregate each sample across channels in double precision. Cast once after the last column shard. */
async function* grouped(reader: ResultReader, columns: readonly string[], groupOf: readonly number[], groups: number, first: number,
  count: number, packetBytes: number, shifts: readonly Affine[] | undefined, signal: AbortSignal) {
  let sums: Float64Array | undefined, least: Float64Array, greatest: Float64Array, seen: Uint32Array;
  for await (const part of readEntries(reader, columns, 0, first, count, packetBytes, signal)) {
    const block = part.block;
    if (block.kind !== 'samples') throw new Error('Bands require raw samples.');
    const cells = groups * block.times.length;
    if (!sums) {
      sums = new Float64Array(cells); seen = new Uint32Array(cells);
      least = new Float64Array(cells).fill(Infinity); greatest = new Float64Array(cells).fill(-Infinity);
    }
    for (let t = 0; t < block.times.length; t++) for (let c = 0; c < part.width; c++) {
      const col = part.offset + c, shift = shifts?.[col], raw = block.values[t * part.width + c]!;
      const v = shift ? (raw - shift.offset) * shift.scale : raw;
      if (!Number.isFinite(v)) continue;
      const at = t * groups + groupOf[col]!;
      sums[at] = sums[at]! + v; seen![at] = seen![at]! + 1;
      least![at] = Math.min(least![at]!, v); greatest![at] = Math.max(greatest![at]!, v);
    }
    if (part.last) {
      const fields = { least: new Float32Array(cells), greatest: new Float32Array(cells), mean: new Float32Array(cells) };
      for (let i = 0; i < cells; i++) {
        const n = seen![i]!;
        fields.least[i] = n ? least![i]! : NaN; fields.greatest[i] = n ? greatest![i]! : NaN;
        fields.mean[i] = n ? sums[i]! / n : NaN;
      }
      yield { first: part.first, times: block.times, fields };
      sums = undefined;
    }
  }
}

/** Fold precisely the raw rows of an evicted span. Coordinates and field indices remain absolute. */
async function recover(field: Field, level: number, first: number, entries: number, size: number,
  blocks: ReturnType<typeof grouped>) {
  const bucket = 8 ** level, sides = level ? 2 : 1;
  const times = new Float64Array(entries * sides), stride = entries * size;
  const values = new Float32Array(stride * sides).fill(NaN);
  let read = 0;
  for await (const block of blocks) for (let frame = 0; frame < block.times.length; frame++, read++) {
    const entry = Math.floor(read / bucket), t = block.times[frame]!;
    if (read % bucket === 0) times[entry * sides] = t;
    if (level) times[entry * sides + 1] = t;
    for (let row = 0; row < size; row++) {
      const at = entry * size + row, v = block.fields[field][frame * size + row]!;
      if (!level) values[at] = v;
      else if (Number.isFinite(v)) {
        const low = values[at]!, high = values[stride + at]!;
        values[at] = Number.isNaN(low) ? v : Math.min(low, v);
        values[stride + at] = Number.isNaN(high) ? v : Math.max(high, v);
      }
    }
  }
  if (read !== entries * bucket) throw new Error('The recording ended inside a committed band span.');
  return new Patch(plotDataset).frames('Group', field, { level, first, at: times, values }).toBytes();
}

/** One incremental LatKit pyramid for the selected groups. Keep recent files, regenerating a cold span on demand. */
export function bandTiles(reader: ResultReader, set: TileSet, chunk: number, policy: ResultPolicy) {
  const groups = set.groups!, groupOf = groupsOf(set.columns, groups);
  const abort = new AbortController(), { signal } = abort;
  const files = new Map<string, Uint8Array>(), index = new Map<string, Uint8Array>();
  const limit = Math.floor(policy.retentionBytes / policy.recentTileSets);
  const empty = new Float32Array();
  let retained = 0, rows = 0, published = -1, writer: TileWriter | undefined, updating: Promise<void> | undefined;
  let shifts: readonly Affine[] | undefined, fields: Field[] = [];
  const keep = (path: string, bytes: Uint8Array) => {
    if (path === 'frames.json' || path === 'base.latk') { index.set(path, bytes); return; }
    const previous = files.get(path);
    if (previous) { retained -= previous.length; files.delete(path); }
    if (bytes.length > limit) return;
    files.set(path, bytes); retained += bytes.length;
    while (retained > limit) {
      const [oldest, old] = files.entries().next().value!;
      retained -= old.length; files.delete(oldest);
    }
  };
  const blocks = (first: number, count: number) => grouped(reader, set.columns, groupOf, groups.length, first, count, policy.packetBytes, shifts, signal);
  const update = async () => {
    const revision = await reader.rows({ columns: set.columns.slice(0, 1), from: 0, count: 1, maxBytes: 16 }, signal);
    if (!writer) {
      await load({ signal });
      signal.throwIfAborted();
      const base = new Data(plotDataset).axis('Time', 's').replace('Group', groups.map(g => g.id), {
        label: groups.map(g => g.label), count: Float64Array.from(groups, g => g.columns.length), series: Float64Array.from(groups, (_, i) => i),
      });
      try { writer = new TileWriter(base, { chunk }); } finally { base.destroy(); }
      writer.apply(new Patch().append('Group', [], { least: empty, greatest: empty, mean: empty }), keep);
    }
    if (revision.rows > rows && set.basis !== 'value') shifts ??= await readShifts(reader, set, policy.packetBytes, signal);
    signal.throwIfAborted();
    if (revision.rows === published) return;
    for await (const block of blocks(rows, revision.rows - rows)) {
      signal.throwIfAborted();
      writer.apply(new Patch().append('Group', Array.from(block.times), block.fields), keep);
      rows += block.times.length;
    }
    if (rows !== revision.rows) throw new Error('The recording ended before its committed band samples.');
    writer.flush(keep);
    const manifest: { frames: { field: Field }[] } = JSON.parse(new TextDecoder().decode(index.get('frames.json')));
    fields = manifest.frames.map(entry => entry.field);
    published = rows;
  };
  const read = async (path: string) => {
    if (!index.size || path === 'frames.json') updating ??= update().finally(() => updating = undefined);
    await updating;
    signal.throwIfAborted();
    const head = index.get(path);
    if (head) return head.slice();
    const cached = files.get(path);
    if (cached) { files.delete(path); files.set(path, cached); return cached.slice(); }
    const match = /^(\d+)\/(\d+)\/(\d+)\.latk$/.exec(path);
    if (!match) throw new Error('Invalid band tile path.');
    const field = fields[Number(match[1])], level = Number(match[2]), first = Number(match[3]) * chunk, bucket = 8 ** level;
    const count = Math.min(chunk, Math.floor(rows / bucket) - first);
    if (!field || count < 1 || !Number.isSafeInteger(first * bucket)) throw new Error('Unknown band tile.');
    const bytes = await recover(field, level, first, count, groups.length, blocks(first * bucket, count * bucket));
    // A manifest refresh can extend this span while it is being regenerated.
    if (count === chunk || first + count === Math.floor(rows / bucket)) keep(path, bytes);
    return bytes.slice();
  };
  return { read, close: () => { abort.abort(); writer?.destroy(); files.clear(); index.clear(); } };
}
