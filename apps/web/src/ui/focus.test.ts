import { expect, it } from 'vitest';
import { rove } from './focus.js';

it('moves around the ends, and from no item onto the first or last', () => {
  expect(['ArrowDown', 'ArrowUp', 'Home', 'End', 'a'].map(key => rove(key, 0, 3))).toEqual([1, 2, 0, 2, undefined]);
  expect(rove('ArrowDown', 2, 3)).toBe(0);
  expect([rove('ArrowDown', -1, 3), rove('ArrowUp', -1, 3)]).toEqual([0, 2]);
  expect([rove('ArrowRight', 1, 2, ['ArrowLeft', 'ArrowRight']), rove('ArrowDown', 1, 2, ['ArrowLeft', 'ArrowRight'])]).toEqual([0, undefined]);
  expect(rove('ArrowDown', -1, 0)).toBeUndefined();
});
