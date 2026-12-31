import { expect, it } from 'vitest';
import { displayCell } from './table.js';

it('shows a number to its precision, and what is not a number as it is', () => {
  const shown = (value: string, steady?: boolean) => displayCell(value, { precision: 6, ...steady !== undefined && { steady } });
  expect(['0.94', '-0', '1234567.8', '1e-9', '', 'North'].map(value => shown(value))).toEqual(['0.94', '0', '1234570', '1e-9', '', 'North']);
  expect(displayCell('0.123456789', {})).toBe('0.123456789');
  // One that changes keeps its width as it passes 1 or 0, and a small one keeps its digits.
  expect(['0.999996', '1.02', '0.94', '-0.5', '0', '49.95231', '0.0001234567'].map(value => shown(value, true)))
    .toEqual(['1.00000', '1.02000', '0.94000', '-0.50000', '0.00000', '49.9523', '0.000123457']);
});
