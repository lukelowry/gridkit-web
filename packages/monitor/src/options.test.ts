import { createPreferences } from 'preferences';
import { expect, it } from 'vitest';
import { monitorFields, monitorOptions, type MonitorSettings } from './options.js';

const read = (value: unknown) => monitorFields.plot.schema.safeParse(value).success;

it('lays the browser’s choices over the site’s, by group where one has several', () => {
  const site: MonitorSettings = { width: 2, x: { hidden: true, precision: 3 }, theme: { grid: { width: 2 } }, controls: { hover: false, keyboard: true } };
  let kept = '{}';
  const preferences = createPreferences(monitorFields, { getItem: () => kept, setItem: (_, value) => { kept = value; } }, () => ({ plot: site }));
  expect(preferences.modified('plot')).toBe(false);
  preferences.set({ plot: { follow: 'trail', x: { precision: 1 }, theme: { grid: { color: 'red' } }, controls: { hover: true } } });
  expect(preferences.value.plot).toEqual({ width: 2, follow: 'trail', x: { hidden: true, precision: 1 },
    theme: { grid: { width: 2, color: 'red' } }, controls: { hover: true, keyboard: true } });
  expect(JSON.parse(kept)).toEqual({ plot: preferences.own.plot });
  expect(monitorOptions(preferences.value.plot)).toMatchObject({ width: 2, follow: 'trail', display: 'auto', grid: true });
  preferences.set({ plot: {} });
  expect([preferences.modified('plot'), kept]).toEqual([false, '{}']);
});

it('refuses what a plot cannot draw', () => {
  expect(read({ follow: null, xRange: { time: [0, 1] }, glow: { radius: 4 }, palette: 'viridis', controls: 'inspect' })).toBe(true);
  expect(read({ colors: { time: { colormap: 'sequential', curve: { domain: 'all', interpolation: 'linear', center: null, anchors: [[0, 0], [1, 1]] } } } })).toBe(true);
  for (const value of [{ xRange: { time: [1, 1] } }, { width: -1 }, { windowSeconds: 0 }, { colorBy: 'Vm' }, { unknown: 1 }, { palette: 'none' },
    { colors: { time: { colormap: { kind: 'categorical', colors: ['red'] }, curve: { domain: 'fixed', interpolation: 'linear', anchors: [[0, 0], [1, 1]] } } } },
    { colors: { time: { colormap: 'viridis', curve: { domain: 'fixed', interpolation: 'linear', anchors: [[1, 0], [0, 1]] } } } }]) expect(read(value)).toBe(false);
});
