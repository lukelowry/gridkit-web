import { MediaQuery } from 'svelte/reactivity';
import { downloadBlob, themeColors } from 'ui';
import { moveFocus } from './focus.js';
import type { Host } from './workspace.svelte.js';

/** The page in a browser. */
export const page: Host = {
  colors: themeColors,
  focus: moveFocus,
  save: downloadBlob,
  // The browser may refuse storage altogether: it is asked only as something is read or kept.
  storage: { getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) },
  history: window.history,
  media: query => new MediaQuery(query),
};
