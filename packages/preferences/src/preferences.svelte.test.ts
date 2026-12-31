import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import * as z from 'zod';
import { applies, createPreferences, settings, type Field } from './index.js';

const { bool, num, only } = settings('test');
type Plot = { width?: number; x?: { unit?: string; precision?: number } };
const plot: Field<Plot> = {
  schema: z.strictObject({ width: z.number(), x: z.strictObject({ unit: z.string(), precision: z.number() }).partial() }).partial() as z.ZodType<Plot>,
  initial: {}, over: (site, own) => ({ ...site, ...own, ...own.x && { x: { ...site.x, ...own.x } } }),
};
const fields = { grid: bool('', 'Grid', true), spacing: only(num('', 'Spacing', 6, 1, 32), 'grid', 'true'), plot };
function storage(text?: string) {
  let held = text ?? null;
  return { getItem: () => held, setItem: vi.fn((_key: string, value: string) => { held = value; }) };
}

it('keeps what each field can read and drops the rest', () => {
  const preferences = createPreferences(fields, storage(JSON.stringify({ grid: false, spacing: 'wide', unknown: 1, plot: { width: 2 } })));
  expect(preferences.own).toEqual({ grid: false, plot: { width: 2 } });
  expect(preferences.value).toMatchObject({ grid: false, spacing: 6, plot: { width: 2 } });
  for (const text of ['[', '[]', 'null']) expect(createPreferences(fields, storage(text)).own).toEqual({});
});

it('lays the browser over the site, and returns to the site on reset', () => {
  let site = $state.raw<{ spacing?: number; plot?: Plot }>({ spacing: 9, plot: { width: 1, x: { precision: 3 } } });
  const store = storage(), preferences = createPreferences(fields, store, () => site);
  preferences.set({ spacing: 12, plot: { x: { unit: 's' } } });
  expect(preferences.value).toMatchObject({ spacing: 12, plot: { width: 1, x: { precision: 3, unit: 's' } } });
  expect(preferences.modified('spacing')).toBe(true);
  // Set back to its default, it is no longer the browser's own.
  preferences.set({ spacing: 9 });
  expect(preferences.modified('spacing')).toBe(false);
  expect(preferences.own).toEqual({ plot: { x: { unit: 's' } } });
  expect(createPreferences(fields, store, () => site).value.plot).toEqual(preferences.value.plot);
  preferences.reset(['plot']);
  expect(preferences.value.plot).toEqual({ width: 1, x: { precision: 3 } });
  site = { spacing: 4 };
  expect(preferences.value.spacing).toBe(4);
  expect(() => preferences.set({ spacing: -1 })).toThrow();
});

it('changes nothing until a draft is applied, and then keeps it', () => {
  const store = storage(), preferences = createPreferences(fields, store), draft = preferences.draft();
  draft.set({ grid: false, spacing: 8 });
  expect(draft.changed).toBe(true);
  expect(preferences.value.grid).toBe(true);
  expect(store.setItem).not.toHaveBeenCalled();
  draft.apply();
  expect(preferences.value).toMatchObject({ grid: false, spacing: 8 });
  expect(JSON.parse(store.getItem()!)).toEqual({ grid: false, spacing: 8 });
  const back = preferences.draft();
  back.set({ grid: true });
  back.set({ grid: false });
  expect(back.changed).toBe(false);
});

it('draws again only what reads the setting changed', () => {
  const preferences = createPreferences(fields, storage()), spacing = vi.fn();
  const stop = $effect.root(() => { $effect(() => spacing(preferences.value.spacing)); });
  flushSync();
  preferences.set({ grid: false });
  flushSync();
  expect(spacing).toHaveBeenCalledOnce();
  preferences.set({ spacing: 7 });
  flushSync();
  expect(spacing).toHaveBeenLastCalledWith(7);
  stop();
});

it('keeps only what changed, beside what another page kept since', () => {
  const store = storage(JSON.stringify({ grid: false })), one = createPreferences(fields, store), other = createPreferences(fields, store);
  one.set({ spacing: 8 });
  other.set({ plot: { width: 2 } });
  expect(JSON.parse(store.getItem()!)).toEqual({ grid: false, spacing: 8, plot: { width: 2 } });
  // Only its own changes are undone.
  other.reset(['grid', 'spacing', 'plot']);
  expect(JSON.parse(store.getItem()!)).toEqual({ spacing: 8 });
});

it('applies a change it cannot keep, and says so until one is kept', () => {
  const store = storage(), preferences = createPreferences(fields, store);
  store.setItem.mockImplementationOnce(() => { throw new Error('full'); });
  preferences.set({ grid: false });
  expect(preferences.value.grid).toBe(false);
  expect(preferences.issue).toBe('Settings applied but could not be saved.');
  expect(applies(fields.spacing, preferences.value)).toBe(false);
  preferences.set({ spacing: 7 });
  expect(preferences.issue).toBe('');
});
