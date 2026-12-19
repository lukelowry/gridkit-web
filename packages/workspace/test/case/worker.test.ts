import { testModels } from '../../../solver/test/models.js';
import { caseReader, Models, targetKey } from 'solver';
import { expect, it, vi } from 'vitest';
import fixture from '../../../solver/test/small.case.json';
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
    const packed = opened.input('msgpack');
    expect(packed.name).toMatch(/\.case\.msgpack$/);
    const [one, two] = await Promise.all([packed.open(), packed.open()]);
    expect(one).toBe(two);
    expect(one.type).toBe('application/msgpack');
    const model = opened.input('json');
    const bytes = await (await model.open()).text();
    expect(bytes).toBe(await file.text());
    const next = opened.recording('one', { wanted: [{ collection: 'buses', output: 'Vr' }] });
    expect(next.recording.monitored_variables.Bus).not.toEqual(first.recording.monitored_variables.Bus);
    for (const id of [1, 2]) {
      const file = new File([JSON.stringify({ header: {}, buses: { 1: { Vr: 1 + id / 100, Vi: 0 } } })], 'example.state.json');
      await opened.ask('state', { file, id });
      expect(opened.input('json')).toBe(model);
    }
    expect(await (await model.open()).text()).toBe(bytes);
    const same = await open(file), changed = await open(new File([bytes + ' '], file.name));
    try {
      expect(same.input('json').name).toBe(model.name);
      expect(changed.input('json').name).not.toBe(model.name);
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
  const read = vi.spyOn(caseReader, 'readCase'), parse = vi.spyOn(caseReader.state, 'parse');
  const opened = await openCase(smallCase(), new AbortController().signal, caseWorker());
  try {
    const file = new File(['{"header":{},"devices":{"line-1":{"tap":1}}}'], 'example.state.json');
    const state = await opened.ask('state', { file, id: 1 });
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
    expect(read).toHaveBeenCalledTimes(1);
    expect(parse).toHaveBeenCalledTimes(1);
  } finally {
    read.mockRestore();
    parse.mockRestore();
    opened.close();
  }
});
