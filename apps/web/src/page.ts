import { onDestroy, tick } from 'svelte';
import { MediaQuery } from 'svelte/reactivity';
import type { Focus, Host } from 'workspace';
import { downloadBlob, generatedBlob, saveLink } from './ui/files.js';
import { themeColors } from './ui/theme.js';

const targets = new Map<Focus, () => void>();
// What was asked to take focus before it showed, as a case's views do while their code loads.
let pending: Focus | undefined;

/** Lets the workspace move focus to `target` while the calling component is mounted. */
export function focusable(target: Focus, focus: () => void) {
  targets.set(target, focus);
  // It takes the focus asked of it before it showed, unless the user has moved it since.
  if (pending === target) void tick().then(() => {
    if (pending !== target) return;
    pending = undefined;
    if (!document.activeElement || document.activeElement === document.body) focus();
  });
  onDestroy(() => { if (targets.get(target) === focus) targets.delete(target); });
}

/** Browser services used by the workspace. */
export const page: Host = {
  colors: themeColors,
  focus(target: Focus) {
    pending = target;
    void tick().then(() => {
      const focus = targets.get(target);
      if (pending !== target || !focus) return;
      pending = undefined;
      focus();
    });
  },
  async download(item) {
    if ('href' in item) return saveLink(item.href, item.file);
    const file = 'blob' in item ? await item.blob : await generatedBlob(item.name === 'log' ? 'text/plain' : 'text/csv', item.write);
    downloadBlob(item.file, file);
  },
  // The browser may refuse storage altogether: it is asked only as something is read or kept.
  storage: { getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) },
  media: query => new MediaQuery(query),
};
