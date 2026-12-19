import { expect, it } from 'vitest';
import type { Channel } from 'solver';
import { quantitiesOf } from '../../src/simulation/channels.js';
import { PlotElements } from '../../src/plot/inspection.js';
const runDataset = 'test';

it('maps the rows a plot draws to bus and device identities without mixing equal ids', () => {
  const bus = { collection: 'buses', id: '1' } as const, line = { collection: 'devices', id: '1' } as const;
  const channels: Channel[] = [
    { row: 0, column: 'bus-v', element: bus, output: 'Vm', unit: 'p.u.', label: 'North' },
    { row: 0, column: 'line-p', element: line, class: 'Branch', output: 'p1', unit: 'p.u.', label: 'Line' },
  ];
  const quantities = quantitiesOf(channels);
  const buses = new PlotElements(runDataset, ['Bus'], quantities.find(q => q.output === 'Vm')!);
  const branches = new PlotElements(runDataset, ['Branch'], quantities.find(q => q.output === 'p1')!);
  expect(buses.of(line)).toBeUndefined();
  expect(branches.of(bus)).toBeUndefined();
  expect(buses.rows(bus)).toEqual([{ data: runDataset, table: 'Bus', ids: ['1'] }]);
  expect(branches.rows(line)).toEqual([{ data: runDataset, table: 'Branch', ids: ['1'] }]);
  expect(branches.channel({ data: runDataset, table: 'Branch', id: '1' })?.element).toEqual(line);
  expect(buses.channel({ data: runDataset, table: 'Bus', id: '1' })?.element).toEqual(bus);
  expect(buses.channel({ data: 'case', table: 'Bus', id: '1' })).toBeUndefined();
  // A table of the run's recording the plot does not draw holds none of its rows.
  expect(new PlotElements(runDataset, ['Bus'], quantities.find(q => q.output === 'p1')!).rows(line)).toEqual([]);
  expect(buses.channel({ data: runDataset, table: 'Other', id: '1' })).toBeUndefined();
  expect(buses.rows({ collection: 'buses', id: 'missing' })).toEqual([]);
  expect(buses.rows(null)).toEqual([]);
});
