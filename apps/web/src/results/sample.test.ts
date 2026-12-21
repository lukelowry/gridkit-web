import { expect, test } from 'vitest';
import { sampleFrame, sampleTime } from './sample.js';

const hit = { frame: 42, frames: 1, at: 1.2, value: .72 };

test('only one identifiable frame can supply the color reading', () => {
  expect(sampleFrame(hit)).toBe(42);
  expect(sampleTime(hit)).toBe('1.200 s');
  expect(sampleFrame({ ...hit, frame: '9007199254740993' })).toBeUndefined();
  expect(sampleFrame(undefined)).toBeUndefined();
  expect(sampleTime(undefined)).toBe('');
});

test('an extreme over several frames shows its span without claiming the color of the first frame', () => {
  const bucket = { ...hit, frames: 64 };
  expect(sampleFrame(bucket)).toBeUndefined();
  expect(sampleTime(bucket)).toBe('1.200 s (64 frames)');
});
