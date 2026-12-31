import { afterEach, expect, it, vi } from 'vitest';
import { Connection } from './connection.svelte.js';

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it('stops scheduled retries and recovery when disposed', async () => {
  vi.useFakeTimers();
  const open = vi.fn<() => Promise<object | null>>().mockRejectedValue(new Error('Offline'));
  const service = new Connection(open);
  await service.connect();
  service.dispose();
  service.recover();
  await service.connect();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(open).toHaveBeenCalledOnce();
});

it('aborts a pending connection without scheduling another attempt', async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;
  const open = vi.fn((next: AbortSignal) => {
    signal = next;
    return new Promise<object>((_, reject) => next.addEventListener('abort', () => reject(next.reason), { once: true }));
  });
  const service = new Connection(open), pending = service.connect();
  service.dispose();
  await pending;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(signal?.aborted).toBe(true);
  expect(service.error).toBe('');
  expect(open).toHaveBeenCalledOnce();
});

it('does not publish a service that answers after disposal', async () => {
  let resolve!: (value: object) => void;
  const service = new Connection(() => new Promise<object>(done => { resolve = done; })), pending = service.connect();
  service.dispose();
  resolve({});
  await pending;
  expect(service.value).toBeNull();
});

it('connects once for everyone who asks, and says why it cannot', async () => {
  const value = {}, open = vi.fn<() => Promise<object | null>>().mockResolvedValue(value), service = new Connection(open);
  expect(await Promise.all([service.get(), service.get()])).toEqual([value, value]);
  await service.connect();
  expect(open).toHaveBeenCalledOnce();
  const absent = new Connection(async () => null), failed = new Connection(async () => { throw new Error('Offline.'); });
  await expect(absent.get()).rejects.toThrow('Unavailable.');
  await expect(failed.get()).rejects.toThrow('Offline.');
  failed.dispose();
});

it('retries a failed connection, waiting longer each time, until it answers', async () => {
  vi.useFakeTimers();
  const unreachable = new Error('Cannot reach the solver.');
  const open = vi.fn<() => Promise<object | null>>().mockRejectedValue(unreachable);
  const service = new Connection(open);
  expect(service.status).toBe('connecting');
  await service.connect();
  expect(service.status).toBe('unreachable');
  expect(service.error).toBe(unreachable.message);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(open).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(3_999);
  expect(open).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(open).toHaveBeenCalledTimes(3);
  // Coming back to the page asks at once. Once answering, nothing more is asked.
  open.mockResolvedValue({});
  service.recover();
  await vi.waitFor(() => expect(service.status).toBe('ready'));
  expect(service.error).toBe('');
  service.recover();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(open).toHaveBeenCalledTimes(4);
});

it('does not ask again what the browser cannot do, until the user does', async () => {
  vi.useFakeTimers();
  const unsupported = Object.assign(new Error('This browser cannot keep simulation results on disk.'), { code: 'unsupported' });
  const open = vi.fn<() => Promise<object | null>>().mockRejectedValue(unsupported);
  const service = new Connection(open);
  await service.connect();
  expect(service.status).toBe('unreachable');
  expect(service.error).toBe(unsupported.message);
  service.recover();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(open).toHaveBeenCalledOnce();
  open.mockResolvedValue({});
  await service.connect();
  expect(service.status).toBe('ready');
});

it('leaves a service there is none of alone until the page is shown again, so one started later appears', async () => {
  vi.useFakeTimers();
  const open = vi.fn<() => Promise<object | null>>().mockResolvedValue(null);
  const service = new Connection(open);
  await service.connect();
  expect(service.status).toBe('absent');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(open).toHaveBeenCalledOnce();
  open.mockResolvedValue({});
  service.recover();
  await vi.waitFor(() => expect(service.status).toBe('ready'));
});
