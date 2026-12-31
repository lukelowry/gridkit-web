import { loadTestLatkit } from '../test/latkit.js';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Data, TileWriter } from 'latkit';
import { runOf, signal } from '../test/run.js';
import type { Columns } from './columns.js';
import { memoryStorage } from './storage.js';
import { TileRecording, type Plan } from './tiles.js';

beforeAll(loadTestLatkit);
const tables = () => new Data('recording').axis('Time', 's').replace('Trace', ['0', '1', '2'], {}).replace('Group', ['west', 'east'], {});
let data: Data;
beforeEach(() => {
  data = tables();
  // What latkit is given to record, drawn as it draws it.
  const { append } = TileWriter.prototype;
  vi.spyOn(TileWriter.prototype, 'append').mockImplementation(function (this: TileWriter, patch) { data.apply(patch); return append.call(this, patch); });
});
afterEach(() => { data.destroy(); vi.restoreAllMocks(); });

const open = async (run: Columns, plans: Record<string, Plan>, packetBytes = 4096) => {
  const tiles = await TileRecording.open(data.toBytes(), await memoryStorage().tiles(), run, { packetBytes, pendingBytes: 1 << 20 });
  tiles.follow(new Map(Object.entries(plans)));
  return tiles;
};
/** Each batch until `count` of them wrote rows. */
async function taken(tiles: TileRecording, count: number) {
  const out: { names: readonly string[]; through: number }[] = [];
  while (out.length < count) {
    const { updates, names, through } = await tiles.next(signal());
    if (!names.length) continue;
    // What names say can be drawn comes with them.
    expect(updates.some(({ kind }) => kind === 'frames')).toBe(true);
    out.push({ names, through });
  }
  return out;
}
const get = (table: string, id: string, field: string, at: number) => data.get(table, id, field, { at });
const value = (columns: Int32Array, field = 'value'): Plan => ({ kind: 'value', table: 'Trace', field, columns });
const band = (groups: Int32Array[], basis: 'value' | 'change' = 'value', reference: { row: number } | { at: number } = { row: 0 }): Plan =>
  ({ kind: 'band', table: 'Group', groups, basis, reference, fields: { least: 'least', greatest: 'greatest', mean: 'mean' } });

it('records a run from its first row to its last, each batch waiting for the rows recorded next', async () => {
  const live = await runOf({ others: ['a', 'b'] }, [0, 1, 2], (row, column) => row * 10 + (column === 'a' ? 1 : 2), { rows: 2 });
  const tiles = await open(live.run, { plot: value(live.columns(null, 'b', 'a')) });
  expect(await taken(tiles, 1)).toEqual([{ names: ['plot'], through: 1 }]);
  const next = taken(tiles, 1);
  live.record(3);
  expect(await next).toEqual([{ names: ['plot'], through: 2 }]);
  // Each column goes to its own row in any order, and nothing where none is recorded.
  expect(['0', '1', '2'].map(id => get('Trace', id, 'value', 2))).toEqual([null, 22, 21]);
  const leaving = new AbortController(), idle = tiles.next(leaving.signal);
  leaving.abort(new Error('Left.'));
  await expect(idle).rejects.toThrow('Left.');
  await tiles.close();
});

it('catches up a field that joins late, then writes all as one batch', async () => {
  const live = await runOf({ others: ['a', 'b', 'c'] }, [0, 1, 2, 3], (row, column) => row * 10 + 'abc'.indexOf(column), { rows: 2 }), { columns } = live;
  const plans = { vm: value(columns('a', 'b', null), 'Vm'), group: band([columns('a', 'c'), columns('b')]) }, tiles = await open(live.run, plans);
  expect(await taken(tiles, 1)).toEqual([{ names: ['vm', 'group'], through: 1 }]);
  tiles.follow(new Map(Object.entries({ ...plans, va: value(columns('b', 'c', null), 'Va') })));
  live.record(4);
  expect(await taken(tiles, 2)).toEqual([{ names: ['va'], through: 1 }, { names: ['vm', 'group', 'va'], through: 3 }]);
  expect([0, 3].map(at => get('Trace', '1', 'Va', at))).toEqual([2, 32]);
  expect(['least', 'greatest', 'mean'].map(field => get('Group', 'west', field, 2))).toEqual([20, 22, 21]);
  await tiles.close();
});

it('keeps fields in step where a derived one has fewer rows ready than the run', async () => {
  const live = await runOf({ angles: ['1'], others: ['Vm'] }, [0, .02, .02, .04], (row, column) => column === 'Vm' ? 1 + row : row * .04 * Math.PI, { events: [.02], rows: 2 });
  const tiles = await open(live.run, { Vm: value(live.columns('Vm', null, null), 'Vm'), df: value(live.columns('df:1', null, null), 'df') });
  // The switch's first row waits for its partner.
  expect(await taken(tiles, 1)).toEqual([{ names: ['Vm', 'df'], through: 0 }]);
  live.record(4);
  expect(await taken(tiles, 1)).toEqual([{ names: ['Vm', 'df'], through: .04 }]);
  expect([get('Trace', '0', 'Vm', .04), get('Trace', '0', 'df', .04)]).toEqual([4, expect.closeTo(1 - Math.exp(-2), 6)]);
  await tiles.close();
});

it('folds each group frame by frame, from its reference in full precision, leaving out what is missing', async () => {
  // Float32 keeps only whole units here: as recorded, a quarter is gone.
  const baseline = 98_000_000, offsets: Record<string, number[]> = { a: [0, .25, .75, .25], b: [0, -1, -1, NaN], c: [0, NaN, NaN, NaN], d: [0, .75, .25, .75] };
  const { run, columns } = await runOf({ others: ['a', 'b', 'c', 'd'] }, [0, 1, 2, 3], (row, column) => baseline + offsets[column]![row]!);
  // A row wider than the packet is still read whole.
  const tiles = await open(run, { band: band([columns('d', 'a'), columns('b', 'c')], 'change', { at: .5 }) }, 24);
  await taken(tiles, 4);
  const at = (group: string, time: number) => ['least', 'greatest', 'mean'].map(field => get('Group', group, field, time));
  expect([at('west', 1), at('west', 2), at('east', 1)]).toEqual([[.25, .75, .5], [.25, .75, .5], [-1, -1, -1]]);
  expect(get('Group', 'east', 'mean', 3)).toBeNull();
  await tiles.close();
});

it('goes on where a field stopped once it is asked for again, and writes nothing while none is', async () => {
  const live = await runOf({ others: ['a'] }, [0, 1, 2], row => row, { rows: 1 }), plan = value(live.columns('a', null, null)), tiles = await open(live.run, { plan });
  await taken(tiles, 1);
  tiles.follow(new Map([['nothing', value(live.columns(null, null, null), 'none')]]));
  live.record(3);
  const next = taken(tiles, 1), { calls } = vi.mocked(TileWriter.prototype.append).mock;
  await new Promise(resolve => setTimeout(resolve));
  expect(calls).toHaveLength(1);
  tiles.follow(new Map([['plan', plan]]));
  expect(await next).toEqual([{ names: ['plan'], through: 2 }]);
  await tiles.close();
});
