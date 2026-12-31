import { Playhead, type View } from 'latkit';
import { loadTestLatkit } from 'solver/test/latkit.ts';
import { beforeAll, expect, it, vi } from 'vitest';
import { Clock } from './clock.svelte.js';

beforeAll(loadTestLatkit);
const view = () => ({ playhead: null }) as unknown as View;
/** A clock of a run that has recorded `range`, and may record more. */
function clockOf(range: [number, number], running = false) {
  const moved = vi.fn(), run = { running }, clock = new Clock(() => run.running, moved), seen = view(), detach = clock.attach(seen);
  clock.extend(range);
  return { clock, moved, run, seen, detach, native: () => seen.playhead! };
}

it('moves every view by one native clock, including views attached before latkit loads', () => {
  const { clock, moved, seen, detach, native } = clockOf([0, 10]), plot = view();
  clock.seek(3);
  clock.start();
  clock.attach(plot);
  expect(native()).toBeInstanceOf(Playhead);
  expect(native().at).toBe(3);
  expect(plot.playhead).toBe(native());
  native().at = 6;
  expect(clock.time).toBe(6);
  expect(moved).toHaveBeenCalledTimes(3);
  detach(); clock.close();
  expect([seen.playhead, plot.playhead]).toEqual([null, null]);
});

it('keeps a replaced run until the views it moved have drawn the next, or that closes', async () => {
  const clock = new Clock(() => false, vi.fn()), release = vi.fn();
  const done = vi.fn(({ signal }: { signal: AbortSignal }) => new Promise<void>(resolve => { signal.addEventListener('abort', () => resolve(), { once: true }); }));
  clock.attach({ done } as unknown as View);
  clock.afterSwap(clock, release);
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(release).not.toHaveBeenCalled();
  clock.close();
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
});

it('plays at its speed, from the start when it is at the end, and keeps seeks within what is recorded', () => {
  const { clock, native } = clockOf([1, 10]);
  clock.start();
  clock.seek(-5); expect(native().at).toBe(1);
  clock.seek(Infinity); expect(native().at).toBe(1);
  clock.seek(12); expect(native().at).toBe(10);
  clock.play(); clock.speed = 2;
  expect([native().at, native().playing, native().rate, clock.playing]).toEqual([1, true, 2, true]);
  clock.pause();
  expect([native().playing, clock.playing]).toEqual([false, false]);
  clock.close();
});

it('follows a run at the newest time recorded, as soon as it is recorded, and stops at its end once it has ended', () => {
  const { clock, run, native } = clockOf([0, 2], true);
  clock.start();
  // Following seeks at once and leaves native playback paused.
  expect([clock.time, native().at, native().playing, native().atEnd, clock.following, clock.playing]).toEqual([2, 2, false, 'wait', true, true]);
  clock.extend([0, 3]);
  expect([native().span, clock.time, native().at]).toEqual([[0, 3], 3, 3]);
  clock.play();
  expect([native().playing, clock.following]).toEqual([true, false]);
  clock.follow();
  expect([native().playing, clock.time]).toEqual([false, 3]);
  run.running = false;
  clock.extend([0, 5]);
  expect([native().atEnd, clock.time, clock.following, clock.playing]).toEqual(['stop', 5, false, false]);
  // A recording that catches up after its run has ended moves its end along.
  clock.extend([0, 6]);
  expect([clock.time, native().at]).toEqual([6, 6]);
  clock.seek(1);
  clock.extend([0, 7]);
  expect(clock.time).toBe(1);
  clock.follow();
  expect(clock.time).toBe(7);
  clock.close();
});

it('plays along a run still recording, waiting at its end, until the run has ended', () => {
  const { clock, run, native } = clockOf([0, 2], true);
  clock.start();
  clock.seek(1);
  clock.play();
  native().at = 2;
  expect([clock.playing, native().playing]).toEqual([true, true]);
  clock.extend([0, 4]);
  expect(native().playing).toBe(true);
  native().at = 4;
  run.running = false;
  clock.extend([0, 4]);
  expect([clock.playing, native().playing]).toEqual([false, false]);
  clock.close();
});
