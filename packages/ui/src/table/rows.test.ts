import { expect, it } from 'vitest';
import type { Entry } from '../domain/entries.js';
import { displayCell } from '../ui/table.js';
import { classesOf, columnsOf, tableSource, type ElementColumn } from './rows.js';

const entry: Entry = { collection: 'devices', id: 'stable-1', label: 'line-1', name: '', class: 'Branch',
  fields: { 'params.R': 0.01, 'ports.bus1': 10001, 'params.custom.label': 'kept' } };
const field = (key: string): ElementColumn => ({ key, label: key, width: 136, read: row => row.fields[key] });

it('shows one class by what its columns read, and every class by class and name', () => {
  const of = () => [field('ports.bus1'), field('params.R')];
  expect(columnsOf([entry], entry, of).map(column => column.key)).toEqual(['ports.bus1', 'params.R']);
  expect(columnsOf([{ ...entry, name: 'North' }], entry, of).map(column => column.key)).toEqual(['name', 'ports.bus1', 'params.R']);
  expect(columnsOf([entry], null, of).map(column => column.key)).toEqual(['class', 'name']);
  expect(tableSource([entry], of()).window('', null, 0, 10)).toMatchObject({ total: 1, rows: [{ cells: ['10001', '0.01'] }] });
});

it('distinguishes same-named classes in different collections', () => {
  const choices = classesOf([entry, { ...entry, id: 'stable-2', collection: 'signals' }]);
  expect(choices.map(choice => choice.display)).toEqual(['Branch (Devices)', 'Branch (Signals)']);
});

it('sorts by what a column reads, and formats display precision without rounding the source or sort order', async () => {
  const rows = [0.77673471656, 0.77673471655].map((value, i) => ({ ...entry, id: String(i), fields: { 'params.R': value } }));
  const result = await tableSource(rows, [{ ...field('params.R'), numeric: true, precision: 6 }]).window('', { column: 0, dir: 'asc' }, 0, 2);
  expect(result.rows.map(row => row.key)).toEqual(['1', '0']);
  expect(result.rows[0]!.cells[0]).toBe('0.77673471655');
  expect(displayCell(result.rows[0]!.cells[0]!, 6)).toBe('0.776735');
  expect(displayCell('1.23456789e-12', 6)).toBe('1.23457e-12');
  expect(displayCell('10000001')).toBe('10000001');
});
