import { expect, it } from 'vitest';
import { recordingBytes } from './fields.js';

it('counts the time column and the first row, and says nothing without an interval', () => {
  expect(recordingBytes({ tmax: 10, dt_monitor: 0.01 }, 4)).toBe(40040);
  expect(recordingBytes({ tmax: 10, dt_monitor: 0.01 }, 140_000)).toBe(1_121_128_008);
  for (const dt_monitor of [undefined, 0, 1e-310]) expect(recordingBytes({ tmax: 10, dt_monitor }, 4)).toBeNull();
});
