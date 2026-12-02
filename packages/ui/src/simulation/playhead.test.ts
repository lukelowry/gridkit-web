import { readFile } from 'node:fs/promises';
import { load, Playhead as NativePlayhead, type View } from 'latkit';
import { beforeAll, expect, it, vi } from 'vitest';
import { Playhead } from './playhead.svelte.js';

beforeAll(async () => {
  const wasm = await WebAssembly.compile(new Uint8Array(await readFile(new URL(import.meta.resolve('latkit/wasm')))));
  await load({ wasm });
});

const view = () => ({ playhead: null }) as unknown as View;

it('binds every view to the same native clock, including views attached before loading', () => {
  const moved = vi.fn(), head = new Playhead(moved), network = view(), plot = view();
  const detach = head.attach(network);
  head.extent([0, 10], false, false);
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

it('updates native playback speed, constrains seeks and listens only while owned', () => {
  const head = new Playhead(vi.fn()), network = view();
  head.extent([1, 10], false, false);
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

it('extends a native live span, keeps hidden playback paused and shows the final committed time', () => {
  const head = new Playhead(vi.fn()), plot = view();
  head.extent([0, 2], true, true); head.initialize(); head.attach(plot);
  const clock = plot.playhead!;
  expect(clock.live).toBe(true);
  head.extent([0, 3], true, true);
  expect(clock.span).toEqual([0, 3]);
  head.visible(false, true); head.extent([0, 4], true, true);
  expect(clock.live).toBe(false);
  head.visible(true, true);
  expect(clock.live).toBe(true);
  head.extent([0, 5], false, true);
  expect(clock.live).toBe(false);
  expect(head.time).toBe(5);
  head.close();
});
