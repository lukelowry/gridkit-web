import { expect, it } from 'vitest';
import { estimateRecording } from './recording.js';

it('includes the time column and the initial sample, and handles an unspecified interval', () => {
  const selection = { valid: true, columns: 4, headerBytes: 64 };
  expect(estimateRecording({ tmax: 10, dt_monitor: 0.01 }, selection)).toEqual({ bytes: 40040, issue: '' });
  expect(estimateRecording({ tmax: 10 }, selection)).toEqual({ bytes: null, issue: '' });
  expect(estimateRecording({ tmax: 10, dt_monitor: 0 }, selection).bytes).toBeNull();
  expect(estimateRecording({ tmax: 10, dt_monitor: 1e-310 }, selection).bytes).toBeNull();
});

it('blocks invalid, empty or oversized recordings before asking the solver to start', () => {
  const selection = { valid: true, columns: 140000, headerBytes: 2100000 };
  const estimate = (overrides = {}) => estimateRecording({ tmax: 10, dt_monitor: 0.01 }, { ...selection, ...overrides });
  expect(estimate()).toMatchObject({ issue: '', bytes: 1121128008 });
  expect(estimate({ columns: 0 })).toEqual({ issue: expect.stringContaining('at least one'), bytes: null });
  expect(estimate({ valid: false }).issue).toContain('Invalid monitors');
  expect(estimate({ columns: 2_100_000 }).issue).toContain('fewer');
  expect(estimate({ headerBytes: 1 << 24 }).issue).toContain('fewer');
});
