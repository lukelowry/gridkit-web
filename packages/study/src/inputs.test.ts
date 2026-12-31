import { pickedFile, type LibraryCase, type LibraryFile } from 'library';
import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import { listed, openStudy, partitionFile, stateFile } from '../test/study.js';
import type { StudyInputs } from './inputs.svelte.js';

const own = () => stateFile('example.state.msgpack', { 1: { Vr: 1.02, Vi: -0.1 } });
const peak = () => stateFile('example.peak.state.msgpack', { 1: { Vr: 0.98, Vi: -0.2 } });
/** `file`, listed beside a case, read by `open`. */
const beside = (file: File, open: LibraryFile['open']): LibraryFile => ({ ...pickedFile(file), open });
const withStates = (...state: LibraryFile[]): LibraryCase => ({ ...listed(), inputs: { state, partition: [] } });
const stems = (inputs: StudyInputs) => inputs.state.files.map(file => file.stem);
type Opened = Awaited<ReturnType<typeof openStudy>>;
/** Bus 1's voltage in the state read, once it is. */
const voltage = async ({ inputs, opened }: Pick<Opened, 'inputs' | 'opened'>) => {
  await vi.waitFor(() => expect(inputs.state.value).not.toBeNull());
  return (await inputs.state.value!.element(opened.document.rows('buses')[0]!.ref))?.Vr;
};

it('starts from the state named for the case, read once something asks, and reads each chosen since at once', async () => {
  const parts = await openStudy({ source: listed(peak(), own()) }), { inputs, study } = parts;
  flushSync();
  expect(stems(inputs)).toEqual(['example', 'example.peak']);
  expect(inputs.state.file).toBe(inputs.state.files[0]);
  expect([inputs.state.value, inputs.state.loading, inputs.blocker]).toEqual([null, false, 'Reading the starting state…']);
  void inputs.state.read();
  expect(inputs.state.loading).toBe(true);
  expect(await voltage(parts)).toBe(1.02);
  // Each state gives only the first of the case's two buses.
  expect([inputs.state.issues, inputs.blocker]).toEqual([['1 bus has no state.'], '']);

  inputs.select('state', inputs.state.files[1]!);
  expect(study.value.state_file).toBe('example.peak.state.msgpack');
  expect([inputs.state.value, inputs.state.issues]).toEqual([null, []]);
  expect(await voltage(parts)).toBe(0.98);
  inputs.select('state', null);
  expect(study.value).not.toHaveProperty('state_file');
  expect([inputs.state.file, inputs.state.issues, inputs.blocker]).toEqual([null, [], '']);
});

it('offers the files beside the case though its solver file names none, and says which it cannot find', async () => {
  const { inputs, study } = await openStudy({ source: listed(own()), file: { tmax: 2, events: [] } });
  expect([stems(inputs), inputs.state.file]).toEqual([['example'], null]);
  for (const value of [42, null, '', '   ', 'missing.json']) {
    study.update({ tmax: 1, events: [], state_file: value });
    expect(inputs.blocker).toContain('state_file must name a');
    study.update({ tmax: 1, events: [], partition_file: value });
    expect(inputs.partition.issues).toEqual([inputs.blocker]);
  }
  study.update({ state_file: 'gone.state.msgpack' });
  expect(inputs.state.error).toBe('Open gone.state.msgpack with the case.');
  study.update({ state_file: './states/../example.state.msgpack' });
  expect(inputs.state.file).toBe(inputs.state.files[0]);
});

it('takes picked files all or none, and says why it took none', async () => {
  const { inputs, study } = await openStudy(), before = study.value, cut = partitionFile('example.partition.msgpack');
  for (const name of ['other.case.msgpack', 'other.solver.json', 'unknown.json', 'data.csv'])
    expect(() => inputs.offer([own(), cut, new File(['{}'], name)])).toThrow('Choose state or partition files.');
  expect(() => inputs.offer([cut], 'state')).toThrow('Choose .state.json or .state.msgpack files.');
  expect([inputs.state.files, inputs.partition.files]).toEqual([[], []]);
  expect(study.value).toBe(before);
  inputs.offer([own(), cut, peak()]);
  expect(study.value).toMatchObject({ state_file: 'example.state.msgpack', partition_file: cut.name });
  expect(stems(inputs)).toEqual(['example', 'example.peak']);
  await vi.waitFor(() => expect(inputs.blocker).toBe(''));
  expect(inputs.partition.value?.leaves.map(leaf => leaf.label)).toEqual(['All']);
});

it('tells a picked file from one beside the case with its short name, and replaces one picked by that name before', async () => {
  const kept = { ...pickedFile(own()), reference: 'states/example.state.msgpack', is: (name: string) => name === 'states/example.state.msgpack' };
  const parts = await openStudy({ source: withStates(kept) }), { inputs } = parts;
  for (const Vr of [1, 0.95]) {
    inputs.offer([stateFile('example.state.msgpack', { 1: { Vr, Vi: 0 } })]);
    expect(inputs.state.files.map(file => file.reference)).toEqual(['states/example.state.msgpack', 'example.state.msgpack']);
    expect(inputs.state.value).toBeNull();
    expect(await voltage(parts)).toBe(Vr);
  }
  inputs.select('state', inputs.state.files[0]!);
  expect(await voltage(parts)).toBe(1.02);
});

it('drops a picked file that cannot be read from the choices, keeps one beside the case, and reads either again', async () => {
  const broken = new File(['[]'], 'example.state.msgpack'), open = vi.fn<LibraryFile['open']>().mockResolvedValueOnce(broken).mockResolvedValue(own());
  const parts = await openStudy({ source: withStates(beside(broken, open)) }), { inputs, study } = parts;
  await inputs.state.read();
  expect(inputs.state.issues).toEqual(['example.state.msgpack: Expected an object at byte 0.']);
  expect(inputs.blocker).toBe(inputs.state.error);
  inputs.offer([new File(['[]'], 'other.state.msgpack')], 'state');
  await vi.waitFor(() => expect(inputs.state.error).toBe('other.state.msgpack: Expected an object at byte 0.'));
  expect(stems(inputs)).toEqual(['example']);
  expect(inputs.state.file?.stem).toBe('other');
  expect(study.value.state_file).toBe('other.state.msgpack');
  inputs.offer([stateFile('other.state.msgpack')]);
  expect(await voltage(parts)).toBe(1);
  expect(stems(inputs)).toEqual(['example', 'other']);
  inputs.select('state', inputs.state.files[0]!);
  expect(await voltage(parts)).toBe(1.02);
  expect(open).toHaveBeenCalledTimes(2);
});

it('reads a corrected file again when it is chosen again', async () => {
  let fixed = false;
  const open = vi.fn(async () => fixed ? own() : new File(['[]'], 'example.state.msgpack'));
  const parts = await openStudy({ source: withStates(beside(own(), open)) }), { inputs } = parts;
  await inputs.state.read();
  await inputs.state.read();
  expect(open).toHaveBeenCalledOnce();
  fixed = true;
  inputs.select('state', inputs.state.file);
  expect(await voltage(parts)).toBe(1.02);
  expect([inputs.state.error, open.mock.calls.length]).toEqual(['', 2]);
});

it('gives up a read superseded, and ignores what it answers late', async () => {
  let answer!: (file: File) => void;
  const open = vi.fn<LibraryFile['open']>().mockReturnValueOnce(new Promise(resolve => { answer = resolve; })).mockResolvedValue(own());
  const parts = await openStudy({ source: withStates(beside(own(), open)) }), { inputs } = parts, [file] = inputs.state.files;
  const first = inputs.state.read();
  inputs.select('state', null);
  flushSync();
  expect(open.mock.calls[0]![0]?.signal?.aborted).toBe(true);
  inputs.select('state', file!);
  flushSync();
  answer(peak());
  await first;
  expect(await voltage(parts)).toBe(1.02);
  expect(open).toHaveBeenCalledTimes(2);
});

it('reads a file once for the views and a download, which outlives the choice', async () => {
  let answer!: (file: File) => void;
  const open = vi.fn<LibraryFile['open']>(() => new Promise(resolve => { answer = resolve; }));
  const { inputs } = await openStudy({ source: withStates(beside(own(), open)) }), [file] = inputs.state.files, bytes = own();
  void inputs.state.read();
  const download = file!.open();
  inputs.select('state', null);
  flushSync();
  expect(open.mock.calls[0]![0]?.signal?.aborted).toBe(false);
  answer(bytes);
  expect(await download).toBe(bytes);
  inputs.select('state', file!);
  await vi.waitFor(() => expect(inputs.state.value).not.toBeNull());
  expect(open).toHaveBeenCalledOnce();
});

it('reads the partition named at once, apart from the state, and only the last chosen', async () => {
  let answer!: (file: File) => void;
  const slow = beside(partitionFile('slow.partition.msgpack'), vi.fn(() => new Promise<File>(resolve => { answer = resolve; })));
  const source = { ...listed(own()), inputs: { state: [pickedFile(own())], partition: [slow, pickedFile(partitionFile('good.partition.msgpack', 'Good'))] } };
  const { inputs, study } = await openStudy({ source, file: { state_file: 'example.state.msgpack', partition_file: 'slow.partition.msgpack' } });
  flushSync();
  expect(inputs.partition.loading).toBe(true);
  inputs.select('partition', inputs.partition.files[1]!);
  await vi.waitFor(() => expect(inputs.partition.value?.leaves[0]?.label).toBe('Good'));
  answer(new File(['{'], 'slow.partition.msgpack'));
  await new Promise(resolve => setTimeout(resolve));
  expect([inputs.partition.error, inputs.state.value, inputs.partition.files.length]).toEqual(['', null, 2]);
  // An edit elsewhere leaves both as they are.
  const { value } = inputs.partition;
  study.setField('tmax', 3);
  flushSync();
  expect(inputs.partition.value).toBe(value);
  study.setField('partition_file', null);
  expect(inputs.partition.value).toBeNull();
});

it('ends what it reads as the case closes', async () => {
  const open = vi.fn<LibraryFile['open']>(({ signal } = {}) => new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const source = { ...listed(), inputs: { state: [beside(own(), open)], partition: [beside(partitionFile('a.partition.msgpack'), open)] } };
  const { inputs } = await openStudy({ source, file: { state_file: 'example.state.msgpack', partition_file: 'a.partition.msgpack' } });
  flushSync();
  const read = inputs.state.read();
  inputs.close();
  await read;
  expect(open.mock.calls.map(([reading]) => reading?.signal?.aborted)).toEqual([true, true]);
  expect([inputs.state.error, inputs.partition.error]).toEqual(['', '']);
});
