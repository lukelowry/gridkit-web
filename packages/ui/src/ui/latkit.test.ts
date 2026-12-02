import { beforeEach, expect, test, vi } from 'vitest';

const shared = vi.hoisted(() => vi.fn());
vi.mock('latkit', () => ({ Gpu: { shared } }));
beforeEach(() => { vi.resetModules(); shared.mockReset(); });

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

test('applies settings before the first view and respects a device-lowered ceiling across other changes', async () => {
  const gpu = { budget: { bytes: 1024, tiles: 256, uploadPerFrame: 32, drawPerFrame: 100 }, lost: false };
  shared.mockResolvedValue(gpu);
  const { configureRenderer, rendererStartup, latkit } = await import('./latkit.js');
  let finish!: () => void;
  rendererStartup(new Promise<void>(resolve => { finish = resolve; }));
  const pending = latkit();
  configureRenderer({ bytes: 800, tiles: 150 }, 1000);
  finish();
  await pending;
  expect(gpu.budget).toMatchObject({ bytes: 800, tiles: 150 });
  gpu.budget.bytes = 400;
  configureRenderer({ bytes: 800, tiles: 200 }, 1000);
  configureRenderer({}, 1000);
  expect(gpu.budget).toMatchObject({ bytes: 400, tiles: 256 });
});

test('a disposed view leaves a pending deployment-settings wait promptly', async () => {
  const { rendererStartup, latkit } = await import('./latkit.js');
  rendererStartup(new Promise<void>(() => {}));
  const life = new AbortController();
  const result = latkit(life.signal);
  life.abort(new Error('view closed'));
  await expect(result).rejects.toThrow('view closed');
});
