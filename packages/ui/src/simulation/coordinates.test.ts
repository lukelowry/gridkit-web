import { beforeAll, expect, it, vi } from 'vitest';
import type { Channel } from '@gridkit/library/gridkit';
import { loadTestLatkit } from '../../test/latkit.js';
import { quantitiesOf } from './channels.js';
import { Coordinates, canColorChannels, overlap, pairChannels } from './coordinates.svelte.js';

import { colorDomain, traceColorSource } from './plot.js';

beforeAll(loadTestLatkit);
const bus = (id: string, output: string): Channel => ({ element: { collection: 'buses', id },
  column: id + output, output, unit: 'p.u.', label: id, description: output });

it('pairs by element, keeps a loop in time order and breaks at a missing coordinate across batches', async () => {
  const [x, y] = quantitiesOf([bus('a', 'Vr'), bus('b', 'Vr'), bus('c', 'Vr'), bus('b', 'Vi'), bus('a', 'Vi')]);
  const device = quantitiesOf([{ ...bus('a', 'Vi'), element: { collection: 'devices', id: 'a' } }])[0]!;
  expect(overlap(x!, device)).toBe(false);
  expect(pairChannels(x!, y!).map(pair => [pair.channel.column, pair.y])).toEqual([['aVr', 'aVi'], ['bVr', 'bVi']]);
  const failed = vi.fn();
  const plot = new Coordinates(x!, y!, {
    valuesAt: vi.fn(),
    async coordinates(columns, _, append) {
      expect(columns).toEqual(['aVr', 'aVi', 'bVr', 'bVi']);
      append({ times: Float64Array.of(0, 1), values: Float64Array.of(0, 0, 9, 9, 1, 0, 8, NaN) });
      append({ times: Float64Array.of(2, 3), values: Float64Array.of(1, 1, 7, 7, 0, 0, 6, 6) });
    },
  }, 'value', null, () => 0, () => {}, failed);
  try {
    await vi.waitFor(() => expect(plot.through).toBe(3));
    expect(failed).not.toHaveBeenCalled();
    expect(plot.point(0)).toEqual({ x: 0, y: 0, t: 0 });
    expect(plot.point(6)).toEqual({ x: 0, y: 0, t: 3 });
    expect(plot.source.query({ of: 'segments' }).ids).toEqual([2, 4, 6, 7]);
    expect(plot.source.get('cursor', 0, 'y', { at: 2 })).toBe(1);
  } finally { plot.close(); }
});

it('stops an oversized coordinate mapping before allocating its sample tables', async () => {
  const [x] = quantitiesOf([bus('a', 'Vr'), bus('b', 'Vr')]);
  let stopped = false;
  const failed = vi.fn();
  const plot = new Coordinates(x!, null, {
    valuesAt: vi.fn(),
    async coordinates(_, signal, append) {
      append({ times: new Float64Array(500_001), values: new Float64Array() });
      stopped = signal.aborted;
    },
  }, 'value', null, () => 0, () => {}, failed);
  try {
    await vi.waitFor(() => expect(plot.tooLarge).toBe(true));
    expect(stopped).toBe(true);
    expect(plot.at(0, 0)).toBeNull();
    expect(failed).not.toHaveBeenCalled();
  } finally { plot.close(); }
});

it('joins color by element, preserves uncolored geometry and excludes gaps from the scale', async () => {
  const [x, y, color, spare] = quantitiesOf([bus('a', 'Vr'), bus('b', 'Vr'), bus('c', 'Vr'), bus('b', 'Vi'), bus('a', 'Vi'),
    bus('c', 'Vm'), bus('b', 'Vm'), bus('c', 'P')]);
  expect(canColorChannels(x!, y!, spare!)).toBe(false);
  expect(canColorChannels(x!, y!, color!)).toBe(true);
  const plot = new Coordinates(x!, y!, {
    valuesAt: vi.fn(),
    async coordinates(columns, _, append) {
      expect(columns).toEqual(['aVr', 'aVi', 'bVr', 'bVi', 'bVm']);
      append({ times: Float64Array.of(0, 1, 2), values: Float64Array.of(0, 0, 2, 3, 12, 1, 1, 3, 4, 18, 2, 2, NaN, 4, 100) });
    },
  }, 'value', null, () => 0, () => {}, cause => { throw cause; }, color!);
  try {
    await vi.waitFor(() => expect(plot.through).toBe(2));
    expect(plot.extent?.color).toEqual([12, 18]);
    expect(plot.at(1, .5)).toEqual({ x: 2.5, y: 3.5, t: .5, c: 15 });
    expect(plot.at(0, .5)?.c).toBeNaN();
    expect(plot.source.query({ of: 'segments' }).ids).toEqual([2, 3, 4]);
  } finally { plot.close(); }
});

it('fits color independently and shares bounds only between equal quantities and measures', () => {
  const [q] = quantitiesOf([bus('a', 'Vr')]);
  expect(traceColorSource('x', null, q!, null, 'change')).toEqual(traceColorSource('time', q!, null, null, 'value'));
  const raw = traceColorSource('series', null, q!, q!, 'change');
  expect(raw).toEqual(traceColorSource('x', q!, null, null, 'value'));
  expect(raw?.key).not.toBe(traceColorSource('value', null, q!, null, 'change')?.key);
  expect(colorDomain({ centerZero: true }, [-3, 2])).toEqual({ domain: [-3, 3], center: 0 });
  expect(colorDomain({ range: [-1, 1] }, [-9, 9])).toEqual({ domain: [-1, 1] });
  const constant = colorDomain(undefined, [2, 2]).domain;
  expect(constant[0]).toBeLessThan(2);
  expect(constant[1]).toBeGreaterThan(2);
});
