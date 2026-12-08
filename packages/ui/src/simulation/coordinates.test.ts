import { beforeAll, expect, it, vi } from 'vitest';
import type { Channel } from '@gridkit/library/gridkit';
import { loadTestLatkit } from '../../test/latkit.js';
import { quantitiesOf } from './channels.js';
import { Coordinates, overlap, pairChannels } from './coordinates.svelte.js';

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
