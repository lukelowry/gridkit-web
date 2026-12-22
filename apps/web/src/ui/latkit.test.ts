import type { Hit, ViewEvents } from 'latkit';
import { beforeEach, expect, test, vi } from 'vitest';

const { shared, load } = vi.hoisted(() => ({ shared: vi.fn(), load: vi.fn(() => Promise.resolve()) }));
vi.mock('latkit', () => ({ Gpu: { shared }, load }));
vi.mock('workspace', () => ({ renderSignal: (life?: AbortSignal) => life ?? new AbortController().signal }));
beforeEach(() => { vi.resetModules(); shared.mockReset(); load.mockClear(); });

test('device acquisition can retry and uses each consumer’s signal', async () => {
  const gpu = { budget: { bytes: 128, uploadPerFrame: 16 }, lost: false };
  shared.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(gpu);
  const { latkit } = await import('./latkit.js');
  await expect(latkit()).rejects.toThrow('unavailable');
  const life = new AbortController();
  expect(await latkit(life.signal)).toBe(gpu);
  life.abort();
  expect(shared.mock.lastCall?.[0].signal.aborted).toBe(true);
  expect(await latkit()).toBe(gpu);
});

test('asks for the GPU with the budget the settings give, once they arrive, and sets each new one on it', async () => {
  const gpu = { budget: {}, lost: false };
  shared.mockResolvedValue(gpu);
  const { configureRenderer, rendererStartup, latkit } = await import('./latkit.js');
  let finish!: () => void;
  rendererStartup(new Promise<void>(resolve => { finish = resolve; }));
  const pending = latkit();
  configureRenderer({ bytes: 800, tiles: 150 });
  expect(shared).not.toHaveBeenCalled();
  finish();
  await pending;
  expect(shared.mock.lastCall?.[0].budget).toEqual({ bytes: 800, tiles: 150 });
  configureRenderer({}, true);
  expect(gpu.budget).toEqual({ bytes: 160 << 20, uploadPerFrame: 8 << 20 });
  configureRenderer({ bytes: 800, tiles: 150 }, true);
  expect(gpu.budget).toEqual({ bytes: 800, tiles: 150, uploadPerFrame: 8 << 20 });
  // latkit keeps each option left out at its default, and a device's lowered memory.
  configureRenderer({});
  expect(gpu.budget).toEqual({});
});

test('a disposed view leaves a pending deployment-settings wait promptly', async () => {
  const { rendererStartup, latkit } = await import('./latkit.js');
  rendererStartup(new Promise<void>(() => {}));
  const life = new AbortController();
  const result = latkit(life.signal);
  life.abort(new Error('view closed'));
  await expect(result).rejects.toThrow('view closed');
});

test('preloading loads the jobs module beside the GPU, not after it', async () => {
  shared.mockReturnValue(new Promise(() => {}));
  const { preload } = await import('./latkit.js');
  preload();
  expect(load).toHaveBeenCalledWith({ rendering: false, workers: true });
  await vi.waitFor(() => expect(shared).toHaveBeenCalled());
});

test('menus use the nearest actionable hit and only use the selection for an empty keyboard menu', async () => {
  const { menuTarget } = await import('./latkit.js');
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
