import { testModels } from '../../../solver/test/models.js';
import { caseReader, Models, targetKey } from 'solver';
import { expect, it, vi } from 'vitest';
import fixture from '../../../solver/test/small.case.json';
import { caseFile, openCase } from '../../src/case/open.svelte.js';
import { caseWorker, smallCase, openTestCase } from '../cases.js';

it('keeps the prepared case file across state selections and study compilation', async () => {
  const opened = await openTestCase(fixture);
  try {
    const first = opened.compile('one', { wanted: [] });
    expect(opened.compile('two', { wanted: [] })).toBe(first);
    const { name } = await first;
    const model = caseFile(opened, name);
    const bytes = await (await model.open()).text();
    for (const id of [1, 2]) {
      const file = new File([JSON.stringify({ header: {}, buses: { 1: { Vr: 1 + id / 100, Vi: 0 } } })], 'example.state.json');
      await opened.ask('state', { file, id });
      expect((await opened.compile('one', { wanted: [] })).name).toBe(name);
    }
    expect(await (await model.open()).text()).toBe(bytes);
  } finally { opened.close(); }
});

it('keeps independent lazy files for two registries without replacing the inspection document', async () => {
  const opened = await openTestCase(fixture);
  try {
    const document = opened.document;
    const wanted = [{ collection: 'devices', class: 'Branch', output: 'p1' }] as const;
    const [full, limited] = await Promise.all([
      opened.compile('one', { wanted }),
      opened.compile('other', { wanted, registry: { revision: 'limited', models: [{ ...testModels.get('Branch')!, monitors: [] }] } }),
    ]);
    expect(full.channels.some(channel => channel.output === 'p1')).toBe(true);
    expect(limited.channels.some(channel => channel.output === 'p1')).toBe(false);
    const read = async (name: string) => (await caseFile(opened, name).open()).text();
    expect(await read(full.name)).not.toEqual(await read(limited.name));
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
    const compile = () => opened.compile('one', { wanted: [] });
    const offline = await compile();
    expect(offline.channels.some(channel => channel.output === 'output')).toBe(false);

    const updated = await opened.setModels(testModels);
    expect(updated?.id).toBe(state.id);
    expect(updated?.fields.get(branch)?.some(field => field.id === 'state.phase')).toBe(true);
    expect(opened.document.get(device.ref)?.value.ports.input).toEqual(before.find('signals', 0));
    expect(await opened.ask('issues', {})).toMatchObject([{ field: 'ports.input' }]);
    const online = await compile();
    expect(online.channels.find(channel => channel.output === 'output')?.element).toEqual(device.ref);
    expect(online.name).not.toBe(offline.name);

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
