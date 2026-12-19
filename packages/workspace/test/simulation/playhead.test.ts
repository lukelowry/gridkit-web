import { loadTestLatkit } from '../latkit.js';
import { Playhead as NativePlayhead, type View } from 'latkit';
import { beforeAll, expect, it, vi } from 'vitest';
import { Playhead } from '../../src/simulation/playhead.svelte.js';

beforeAll(loadTestLatkit);

const view = () => ({ playhead: null }) as unknown as View;

it('attaches every view to the same native clock, including views attached before loading', () => {
  const moved = vi.fn(), head = new Playhead(moved), network = view(), plot = view();
  const detach = head.attach(network);
  head.extent([0, 10], false);
  head.show(3);
  head.initialize();
  head.attach(plot);
  const clock = network.playhead!;
  expect(clock).toBeInstanceOf(NativePlayhead);
  expect(clock.at).toBe(3);
  expect(plot.playhead).toBe(clock);
  clock.at = 6;
  expect(head.time).toBe(6);
  expect(moved).toHaveBeenLastCalledWith(6);
  detach(); head.close();
  expect(network.playhead).toBeNull();
  expect(plot.playhead).toBeNull();
});

it('keeps a replaced source until the reused canvas finishes or closes', async () => {
  const clock = new Playhead(vi.fn()), release = vi.fn();
  const done = vi.fn(({ signal }: { signal: AbortSignal }) => new Promise<void>(resolve => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  }));
  clock.attach({ done } as unknown as View);
  clock.afterSwap(clock, release);
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(release).not.toHaveBeenCalled();
  clock.close();
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
});

it('updates native playback speed, constrains seeks and listens only while owned', () => {
  const head = new Playhead(vi.fn()), network = view();
  head.extent([1, 10], false);
  head.initialize(); head.attach(network);
  const clock = network.playhead!;
  head.show(-5); expect(clock.at).toBe(1);
  head.play(); head.speed = 2;
  expect(clock.playing).toBe(true);
  expect(clock.rate).toBe(2);
  head.pause(); expect(clock.playing).toBe(false);
  head.show(20); expect(clock.at).toBe(10);
  head.close(); head.initialize(); expect(network.playhead).toBeNull();
});

it('follows a run at the newest time recorded, as soon as it is recorded, and stops at its end once it has ended', () => {
  const head = new Playhead(vi.fn()), plot = view();
  head.extent([0, 2], true); head.follow(); head.initialize(); head.attach(plot);
  const clock = plot.playhead!;
  // Following seeks immediately and leaves native playback paused.
  expect([head.time, clock.at, clock.playing]).toEqual([2, 2, false]);
  expect(clock.atEnd).toBe('wait');
  head.extent([0, 3], true);
  expect(clock.span).toEqual([0, 3]);
  expect([head.time, clock.at]).toEqual([3, 3]);
  // Following stops playback.
  head.play();
  expect(clock.playing).toBe(true);
  head.follow();
  expect([clock.playing, head.playing, head.time]).toEqual([false, false, 3]);
  head.extent([0, 5], false);
  expect(clock.atEnd).toBe('stop');
  expect([head.time, clock.at]).toEqual([5, 5]);
  // A recording that catches up after the run has ended moves its end along.
  head.extent([0, 6], false);
  expect([head.time, clock.at]).toEqual([6, 6]);
  head.show(1);
  head.extent([0, 7], false);
  expect(head.time).toBe(1);
  head.follow();
  expect(head.time).toBe(7);
  head.close();
});

it('plays along a run still recording, waiting at its end, until the run has ended', () => {
  const head = new Playhead(vi.fn()), network = view();
  head.extent([0, 2], true); head.initialize(); head.attach(network);
  const clock = network.playhead!;
  head.show(2);
  head.play();
  expect([head.playing, clock.playing]).toEqual([true, true]);
  head.extent([0, 4], true);
  expect([head.time, clock.at, clock.playing]).toEqual([4, 4, true]);
  head.extent([0, 4], false);
  expect([head.playing, clock.playing]).toEqual([false, false]);
  head.close();
});
