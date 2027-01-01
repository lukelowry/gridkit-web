import { loadTestLatkit } from 'solver/test/latkit.ts';
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import { openState, testNetwork, withDc } from '../test/network.js';
import { NetworkData } from './data.js';

const { signal } = new AbortController(), still = { recorded: null };
beforeAll(loadTestLatkit);
async function testData(options: Parameters<typeof testNetwork>[0] = {}) {
  const { network, opened, ...rest } = await testNetwork(options), data = new NetworkData(opened), columns = vi.spyOn(opened, 'columns');
  onTestFinished(() => data.destroy());
  return { ...rest, opened, data,
    /** Installs what is drawn now, and answers what was read for it. */
    async install() {
      columns.mockClear();
      await data.install(network.draw(still), signal);
      return columns.mock.calls.map(([table, names]) => [table, names]);
    } };
}
const fieldsOf = ({ sources }: NetworkData, name: string) => Object.fromEntries(sources.find(source => source.name === name)!.describe().tables
  .map(({ name, fields }) => [name, fields.map(({ name }) => name).sort()]));

it('writes each column once, as a drawing first reads it', async () => {
  const { data, install, row } = await testData();
  await install();
  expect(fieldsOf(data, 'case')).toEqual({ Bus: ['params.kv', 'placement.geographic.latitude', 'placement.geographic.longitude'], Branch: ['ports.bus1', 'ports.bus2'] });
  expect(fieldsOf(data, 'state')).toEqual({});
  expect(await install()).toEqual([]);
  row('branches/width').choose('params.R');
  expect(await install()).toEqual([['Branch', ['params.R']]]);
  expect(fieldsOf(data, 'case').Branch).toEqual(['params.R', 'ports.bus1', 'ports.bus2']);
});

it('holds every class that joins two buses in one table, each with the fields it has', async () => {
  const { data, install, opened, row } = await testData({ source: withDc });
  await install();
  row('branches/width').choose('params.R');
  expect(await install()).toEqual([['Vhvdc1', ['params.R']], ['Branch', ['params.R']]]);
  const [dc, line] = opened.document.ids('devices'), [buses] = data.sources;
  expect(fieldsOf(data, 'case').branches).toEqual(['params.R', 'ports.bus1', 'ports.bus2']);
  expect([dc!, line!].map(id => ['ports.bus1', 'params.R'].map(name => buses.get('branches', id, name)))).toEqual([
    [opened.document.ids('buses')[0], null], [opened.document.ids('buses')[0], 0.01]]);
});

it('replaces the state with the next, and leaves the case as it is', async () => {
  const { data, install, opened, read, row } = await testData({ state: { buses: { 1: { Vr: 1 } } } });
  row('buses/radius').choose('state.Vr');
  await install();
  expect(fieldsOf(data, 'state')).toEqual({ Bus: ['state.Vr'] });
  expect(await install()).toEqual([]);
  read.state = await openState(opened, { buses: { 1: { Vr: 2 } } });
  expect(await install()).toEqual([['Bus', ['state.Vr']]]);
});

it('writes the parts of a partition that are drawn', async () => {
  const { data, install, row } = await testData({ partition: { name: 'All', partitions: [{ name: 'East', internal: [1] }, { name: 'West', internal: [2] }] } });
  await install();
  expect(fieldsOf(data, 'partition')).toEqual({ Bus: ['partition.name'] });
  row('buses/visible').choose('partition.member.0');
  await install();
  expect(fieldsOf(data, 'partition')).toEqual({ Bus: ['partition.member.0', 'partition.name'] });
});
