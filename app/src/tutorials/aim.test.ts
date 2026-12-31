import { expect, it } from 'vitest';
import { Aim, closing } from './aim.js';

const [dock, tab, run, plot] = [{}, {}, {}, {}], step = {}, next = {};
const near = () => true, far = () => false;

it('follows a path at once, and slides to what is near', () => {
  const aim = new Aim<object>();
  expect(aim.at(0, step, [dock], far)).toBe(true);
  expect(aim.lit).toBe(dock);
  expect(aim.at(16, step, [dock], far)).toBe(false);
  expect(aim.at(32, step, [dock, tab], near)).toBe(true);
  expect(aim).toMatchObject({ lit: tab, leaving: false });
});

it('closes here before it opens on a control far away', () => {
  const aim = new Aim<object>();
  aim.at(0, step, [dock], far);
  expect(aim.at(10, step, [dock, tab], far)).toBe(false);
  expect(aim).toMatchObject({ lit: dock, leaving: true });
  expect(aim.at(10 + closing - 1, step, [dock, tab], far)).toBe(false);
  // It opens on what is wanted by then.
  expect(aim.at(10 + closing, step, [dock, tab, run], far)).toBe(true);
  expect(aim).toMatchObject({ lit: run, leaving: false });
});

it('waits out a control that goes for a moment, or one off the path, but never a new step', () => {
  const aim = new Aim<object>();
  aim.at(0, step, [dock, run], near);
  expect(aim.at(10, step, [], near)).toBe(false);
  expect(aim.at(700, step, [dock, run], near)).toBe(false);
  expect(aim.lit).toBe(run);
  aim.at(800, step, [plot], near);
  expect(aim.at(1100, step, [plot], near)).toBe(false);
  expect(aim.at(1200, step, [plot], near)).toBe(true);
  expect(aim.at(1210, next, [tab], near)).toBe(true);
  aim.at(1220, next, [], near);
  expect(aim.at(2020, next, [], near)).toBe(true);
  expect(aim.lit).toBeNull();
});
