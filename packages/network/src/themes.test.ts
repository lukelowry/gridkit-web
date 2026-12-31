import { expect, it } from 'vitest';
import { testSettings } from '../test/network.js';
import { restyled } from './styles.js';
import { applyTheme, networkThemes, themeOf } from './themes.js';

it('writes a theme as ordinary settings, and names it until one of them changes', () => {
  const { preferences } = testSettings({ networkFontSize: 14, styles: { branches: { dash: true } } });
  expect(themeOf(preferences)).toBe('Default');
  applyTheme(preferences, 'Lightning');
  expect(themeOf(preferences)).toBe('Lightning');
  expect(preferences.value).toMatchObject({ ...networkThemes.Lightning.settings, networkFontSize: 14 });
  // A theme leaves alone what no theme writes.
  expect(preferences.value.styles).toEqual({ buses: { visible: false }, branches: { dash: true, glow: { radius: 3, opacity: 0.3 } } });
  preferences.set({ flowWidth: 5 });
  expect(themeOf(preferences)).toBeUndefined();
  applyTheme(preferences, 'Default');
  expect(themeOf(preferences)).toBe('Default');
  expect(preferences.own).toEqual({ networkFontSize: 14, styles: { branches: { dash: true } } });
  preferences.set({ styles: restyled(preferences.value.styles, 'buses', { visible: false }) });
  expect(themeOf(preferences)).toBeUndefined();
});
