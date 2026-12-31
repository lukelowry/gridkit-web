import { expect, it } from 'vitest';
import { clearest, corners } from './corner.js';

const wide = corners({ left: 0, top: 50, right: 1000, bottom: 800 }, 320, 90), nothing = { lit: null, focused: null, over: [] };

it('stands in the four corners of a wide stage, and one above the other in a narrow one', () => {
  expect(wide.map(({ x, y }) => [x, y])).toEqual([[12, 698], [668, 698], [12, 62], [668, 62]]);
  expect(corners({ left: 0, top: 50, right: 390, bottom: 800 }, 320, 90).map(({ x, y }) => [x, y])).toEqual([[12, 698], [12, 698], [12, 62], [12, 62]]);
});

it('stays where it is until another corner covers less, and leaves the lit control before anything else', () => {
  expect(clearest(wide, 3, nothing)).toBe(3);
  const [foot, right, top, last] = wide as [typeof wide[0], typeof wide[0], typeof wide[0], typeof wide[0]];
  expect(clearest(wide, 0, { ...nothing, over: [foot] })).toBe(1);
  expect(clearest(wide, 0, { lit: foot, focused: right, over: [top, last] })).toBe(2);
  // Where every corner covers something, the lit control still shows.
  expect(clearest(wide, 0, { lit: foot, focused: null, over: wide })).toBe(1);
  // Beside the lit control is too close.
  expect(clearest(wide, 0, { ...nothing, lit: { ...foot, y: foot.y - 100 } })).toBe(1);
});
