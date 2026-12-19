import { onDestroy, tick } from 'svelte';
import { isTable, type Focus, type Host } from 'workspace';
import { downloadBlob, save, saveLink } from './ui/files.js';
import { themeColors } from './ui/theme.js';

type Target = 'network' | 'table' | 'solver' | 'welcome';
const targets = new Map<Target, () => void>();
// What was asked to take focus before it showed, as a case's views do while their code loads.
let pending: Target | undefined;

/** Lets the workspace move focus to `target` while the calling component is mounted. */
export function focusable(target: Target, focus: () => void) {
  targets.set(target, focus);
  // It takes the focus asked of it before it showed, unless the user has moved it since.
  if (pending === target) void tick().then(() => {
    if (pending !== target) return;
    pending = undefined;
    if (!document.activeElement || document.activeElement === document.body) focus();
  });
  onDestroy(() => { if (targets.get(target) === focus) targets.delete(target); });
}

/** The page, as the workspace asks it to draw, focus and save. */
export const page: Host = {
  colors: themeColors,
  focus(view: Focus) {
    const target = view !== 'welcome' && isTable(view) ? 'table' : view;
    pending = target;
    void tick().then(() => {
      const focus = targets.get(target);
      if (pending !== target || !focus) return;
      pending = undefined;
      focus();
    });
  },
  async save(item) {
    if ('write' in item) return save(item.file, item.write);
    if ('blob' in item) downloadBlob(item.file, await item.blob);
    else saveLink(item.href, item.file);
    return true;
  },
};
