import { compiledFile } from '../../../solver/test/compile.js';
import { testModels } from '../../../solver/test/models.js';
import { caseReader, Models, targetKey } from 'solver';
import { expect, it, vi } from 'vitest';
import fixture from '../../../solver/test/small.case.json';
import { batchSize } from '../../src/case/protocol.js';
import { openCase } from '../../src/case/open.svelte.js';
import { caseWorker, smallCase, openTestCase } from '../cases.js';

it('reuses the exact case bytes across recordings, state changes and case reopens', async () => {
  const file = smallCase();
  const open = (source: File) => openCase(source, new AbortController().signal, caseWorker(), testModels);
  const opened = await open(file);
  try {
    const first = opened.recording('one', { wanted: [] });
    expect(opened.recording('two', { wanted: [] })).toBe(first);
    expect(first.recording.channels).toBe(opened.recording('two', { wanted: [] }).recording.channels);
    const packed = opened.input;
    expect(packed.name).toMatch(/\.case\.msgpack$/);
    const [one, two] = await Promise.all([packed.open(), packed.open()]);
    expect(one).toBe(two);
    expect(one.type).toBe('application/msgpack');
    const next = opened.recording('one', { wanted: [{ collection: 'buses', output: 'Vr' }] });
    expect(next.recording.monitored_variables.Bus).not.toEqual(first.recording.monitored_variables.Bus);
    for (const id of [1, 2]) {
      const file = compiledFile('example.state.msgpack', { header: {}, buses: { 1: { Vr: 1 + id / 100, Vi: 0 } } });
      await opened.ask('state', { file, id });
      expect(await opened.input.open()).toBe(one);
    }
    const same = await open(file), changed = await open(compiledFile(file.name, { ...fixture, header: { case_name: 'changed' } }));
    try {
      expect(same.input.name).toBe(packed.name);
      expect(changed.input.name).not.toBe(packed.name);
    } finally { same.close(); changed.close(); }
  } finally { opened.close(); }
});

it('uses one input for two registries with independent recording selections', async () => {
  const opened = await openTestCase(fixture);
  try {
    const document = opened.document;
    const wanted = [{ collection: 'devices', class: 'Branch', output: 'p1' }] as const;
    const [full, limited] = await Promise.all([
      opened.recording('one', { wanted }),
      opened.recording('other', { wanted, models: new Models([{ ...testModels.get('Branch')!, monitors: [] }], 'limited') }),
    ]);
    expect(full.recording.channels.some(channel => channel.output === 'p1')).toBe(true);
    expect(limited.recording.channels.some(channel => channel.output === 'p1')).toBe(false);
    expect(full.recording.monitored_variables.Branch).toEqual({ '*': ['p1'] });
    expect(limited.recording.monitored_variables.Branch).toBeUndefined();
    expect(opened.document).toBe(document);
  } finally { opened.close(); }
});

it('checks the case once and sends a dialog only its own issues', async () => {
  const check = vi.spyOn(caseReader, 'caseIssues').mockImplementation(document => [
    { field: 'id', message: 'Missing', ref: document.rows('buses')[0]!.ref },
    { field: 'name', message: 'Missing', ref: null },
  ]);
  const opened = await openTestCase(fixture);
  try {
    expect(check).not.toHaveBeenCalled();
    const id = opened.document.rows('buses')[0]!.ref.id;
    expect(await opened.ask('issues', { id })).toMatchObject([{ field: 'id', ref: { id } }]);
    expect(await opened.ask('issues', { id: 'unknown' })).toEqual([]);
    expect(await opened.ask('issues', {})).toHaveLength(2);
    expect(check).toHaveBeenCalledTimes(1);
  } finally {
    check.mockRestore();
    opened.close();
  }
});

it('refreshes fields, connections, issues and recording on the same case and state', async () => {
  const opened = await openCase(smallCase(), new AbortController().signal, caseWorker());
  try {
    const file = compiledFile('example.state.msgpack', {header:{},devices:{'line-1':{tap:1}}});
    const { value: state } = await opened.ask('state', { file, id: 1 });
    const before = opened.document, device = before.rows('devices')[1]!;
    const branch = targetKey({ collection: 'devices', class: 'Branch' });
    expect(state.fields.get(branch)?.some(field => field.id === 'state.phase')).toBe(false);
    expect(device.value.ports.input).toBe(0);
    expect(await opened.ask('issues', {})).toEqual([]);
    const recording = () => opened.recording('one', { wanted: [{ collection: 'devices', output: 'output' }] });
    const offline = await recording();
    expect(offline.recording.channels.some(channel => channel.output === 'output')).toBe(false);

    const updated = await opened.setModels(testModels);
    expect(updated?.id).toBe(state.id);
    expect(updated?.fields.get(branch)?.some(field => field.id === 'state.phase')).toBe(true);
    expect(opened.document.get(device.ref)?.value.ports.input).toEqual(before.find('signals', 0));
    expect(await opened.ask('issues', {})).toMatchObject([{ field: 'ports.input' }]);
    const online = await recording();
    expect(online.recording.channels.find(channel => channel.output === 'output')?.element).toEqual(device.ref);
    expect(online.recording.monitored_variables.FutureDevice).toEqual({ '*': ['output'] });

    await opened.setModels(new Models([testModels.get('Branch')!]));
    expect(opened.document.get(device.ref)?.value.ports.input).toBe(0);
    expect(await opened.ask('issues', {})).toEqual([]);
  } finally {
    opened.close();
  }
});

it('reads state columns and examples without decoding case rows', async () => {
  const opened = await openTestCase(fixture);
  const read = vi.spyOn(caseReader, 'readRow');
  try {
    const file = compiledFile('small.state.msgpack', { header: {}, buses: { 1: { Vr: 1, Vi: 0 } } });
    await opened.ask('state', { file, id: 1 });
    const { fields } = await opened.columns('Bus', ['state.Vr', 'state.Vi'], 0, new AbortController().signal, 1);
    expect(fields['state.Vr']).toEqual(new Float64Array([1, NaN]));
    expect(fields['state.Vi']).toEqual(new Float64Array([0, NaN]));
    expect(await opened.ask('categories', { target: { collection: 'buses' }, field: 'state.Vr', state: 1 })).toEqual([1]);
    const table = opened.table({ name: 'state', target: { collection: 'buses', class: 'Bus' }, state: 1, keys: ['name', 'state.Vr', 'state.Vi'] });
    expect(await table.window('', null, 0, 1)).toMatchObject({ total: 2, rows: [{ cells: ['North', '1', '0'] }] });
    expect(read).not.toHaveBeenCalled();
  } finally { read.mockRestore(); opened.close(); }
});

it('keeps mixed case columns in file order and decodes only the requested window', async () => {
  const buses = Array.from({ length: batchSize + 2 }, (_, i) => ({ ...fixture.buses[0]!, number: i + 1, params: { kv: 230, rating: i } }));
  const opened = await openTestCase({ ...fixture, buses });
  const read = vi.spyOn(caseReader, 'readRow');
  try {
    const { signal } = new AbortController();
    await opened.columns('Bus', ['number', 'params.kv'], 0, signal);
    expect(read).not.toHaveBeenCalled();
    const { ids, fields } = await opened.columns('Bus', ['number', 'params.rating'], batchSize, signal);
    expect(ids).toEqual(opened.document.layout.keys.buses.ids.slice(batchSize));
    expect(fields.number).toEqual(new Float64Array([batchSize + 1, batchSize + 2]));
    expect(fields['params.rating']).toEqual(new Float64Array([batchSize, batchSize + 1]));
    expect(read).toHaveBeenCalledTimes(2);
    const table = opened.table({ name: 'model', target: { collection: 'buses', class: 'Bus' }, state: null, keys: ['params.rating'] });
    expect(await table.window('', null, 0, 1)).toMatchObject({ total: buses.length, rows: [{ cells: ['0'] }] });
    expect(read).toHaveBeenCalledTimes(3);
  } finally { read.mockRestore(); opened.close(); }
});
