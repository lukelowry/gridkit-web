import { testDocument } from 'formats/test/inputs.ts';
import { expect, it } from 'vitest';
import fixture from 'formats/test/small.case.json';
import { spreadOf } from './spread.js';

it('measures a drawing by its longest side and its middle branch, in quarter steps of a doubling', () => {
  const at = (positions: [number, number][]) => testDocument({ ...fixture, signals: [],
    buses: positions.map(([longitude, latitude], i) => ({ ...fixture.buses[0], number: i + 1, extension: { longitude, latitude } })),
    devices: positions.slice(1).map((_, i) => ({ class: 'Branch', id: String(i), ports: { bus1: i + 1, bus2: i + 2 }, params: {} })) });
  expect(spreadOf(at([[0, 0], [1, 0], [3, 0], [8, 0]]), 'geographic')).toEqual({ extent: 8, spacing: 2, height: 1.2, placed: true });
  expect(spreadOf(at([[0, 0], [1, 0], [3, 0], [8.2, 0]]), 'geographic').extent).toBe(8);
  expect(spreadOf(at([[4, 4]]), 'geographic')).toEqual({ extent: 0, spacing: 0, height: 0, placed: true });
  // Without positions, by what latkit's layout places.
  expect(spreadOf(at([[0, 0], [1, 0]]), 'network')).toMatchObject({ placed: false, spacing: 2 ** 5.25 });
});
