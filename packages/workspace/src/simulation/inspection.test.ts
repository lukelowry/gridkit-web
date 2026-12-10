import { expect, it } from 'vitest';
import type { Channel } from '@gridkit/library/gridkit';
import { PlotElements } from './inspection.js';
import { runDataset } from './sampled.js';

it('maps the rows a plot draws to bus and device identities without mixing equal ids', () => {
  const bus = { collection: 'buses', id: '1' } as const, line = { collection: 'devices', id: '1' } as const;
  const channels: Channel[] = [
    { column: 'bus-v', element: bus, output: 'Vm', unit: 'p.u.', label: 'North' },
    { column: 'line-p', element: line, class: 'Branch', output: 'p1', unit: 'p.u.', label: 'Line' },
  ];
  const links = new PlotElements(['Bus', 'Branch'], channels);
  expect(links.rows(bus)).toEqual([{ data: runDataset, table: 'Bus', ids: ['1'] }]);
  expect(links.rows(line)).toEqual([{ data: runDataset, table: 'Branch', ids: ['1'] }]);
  expect(links.channel({ data: runDataset, table: 'Branch', id: '1' })?.element).toEqual(line);
  expect(links.channel({ data: runDataset, table: 'Bus', id: '1' })?.element).toEqual(bus);
  expect(links.channel({ data: 'case', table: 'Bus', id: '1' })).toBeUndefined();
  // A table of the run's recording the plot does not draw holds none of its rows.
  expect(new PlotElements(['Bus'], channels).rows(line)).toEqual([]);
  expect(links.channel({ data: runDataset, table: 'Other', id: '1' })).toBeUndefined();
  expect(links.rows({ collection: 'buses', id: 'missing' })).toEqual([]);
  expect(links.rows(null)).toEqual([]);
});
