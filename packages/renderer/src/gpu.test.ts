import type { Hit, ViewEvents } from 'latkit';
import { beforeEach, expect, test, vi } from 'vitest';
import { menuTarget } from './menu.js';

const { shared, load } = vi.hoisted(() => ({ shared: vi.fn(), load: vi.fn(() => Promise.resolve()) }));
vi.mock('latkit', () => ({ Gpu: { shared }, load }));
beforeEach(() => { vi.resetModules(); shared.mockReset(); load.mockClear(); });

test('asks again for a device that failed, for as long as each view wants it', async () => {
  const gpu = { budget: {}, lost: false };
  shared.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(gpu);
  const { latkit } = await import('./gpu.js');
  await expect(latkit()).rejects.toThrow('unavailable');
  const life = new AbortController();
  expect(await latkit(life.signal)).toBe(gpu);
  life.abort();
  expect(shared.mock.lastCall?.[0].signal.aborted).toBe(true);
  expect(await latkit()).toBe(gpu);
});

test('loads its modules at once, and opens the GPU with the budget the site sets once that is read', async () => {
  const gpu = { budget: {}, lost: false };
  shared.mockResolvedValue(gpu);
  const { denseLines, latkit, startRenderer } = await import('./gpu.js');
  let read!: (settings: { budget: object }) => void;
  startRenderer(new Promise(resolve => { read = resolve; }));
  expect(load).toHaveBeenCalledWith({ rendering: false, workers: true });
  const pending = latkit();
  expect(shared).not.toHaveBeenCalled();
  read({ budget: { bytes: 800, tiles: 150 } });
  await pending;
  expect(shared.mock.lastCall?.[0].budget).toEqual({ bytes: 800, tiles: 150 });
  denseLines(true);
  expect(gpu.budget).toEqual({ bytes: 800, tiles: 150, uploadPerFrame: 8 << 20 });
  denseLines(false);
  expect(gpu.budget).toEqual({ bytes: 800, tiles: 150 });
});

test('opens without the site’s settings where they cannot be read, and lets a closed view stop waiting for them', async () => {
  shared.mockResolvedValue({ budget: {}, lost: false });
  const { latkit, startRenderer } = await import('./gpu.js');
  startRenderer(new Promise(() => {}));
  const life = new AbortController(), result = latkit(life.signal);
  life.abort(new Error('view closed'));
  await expect(result).rejects.toThrow('view closed');
  startRenderer(Promise.reject(new Error('unreadable')));
  await latkit();
  expect(shared.mock.lastCall?.[0].budget).toEqual({});
});

test('menus use the nearest actionable hit and only use the selection for an empty keyboard menu', () => {
  const selected = { collection: 'buses', id: '1' } as const, other = { collection: 'buses', id: '2' } as const;
  const hit = (table: string): Hit => ({ row: { data: 'case', table, id: '2' }, point: [0, 0], position: [0, 0, 0], distance: 0 });
  const menu = (device: 'mouse' | 'keyboard', ...hits: Hit[]) => {
    const trigger: ViewEvents['menu']['trigger'] = { device, point: [0, 0], modifiers: { shift: false, control: false, alt: false, meta: false } };
    return menuTarget({ hits, trigger }, row => row.table === 'Bus' ? other : undefined, selected);
  };
  expect(menu('mouse', hit('Label'), hit('Bus'))).toBe(other);
  expect(menu('mouse')).toBeNull();
  expect(menu('keyboard', hit('Label'))).toBeNull();
  expect(menu('keyboard')).toBe(selected);
});
