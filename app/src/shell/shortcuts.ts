import { shortcuts, type ShortcutId } from 'ui';
import type { CaseSession } from '../session.svelte.js';
import type { Workspace } from '../workspace.svelte.js';

/** Whether `event` is the key `id` names, with no modifier held. */
const pressed = (event: KeyboardEvent, id: ShortcutId) =>
  !event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.getModifierState('AltGraph') && event.key === shortcuts[id];

/** Keys that act on the case shown rather than on a control. */
export function shortcutKey({ dialogs, host }: Workspace, { open, views }: CaseSession, event: KeyboardEvent) {
  const { target } = event;
  if (dialogs.shown.length || event.defaultPrevented || event.isComposing || event.repeat || !(target instanceof Element)
    || document.querySelector('[popover="auto"]:popover-open') || !target.closest('.view-pane, .element-table')
    || target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), dialog, [role="dialog"], [role="separator"]')) return;
  // A canvas answers Escape itself, and a table Enter.
  const canvas = target instanceof HTMLCanvasElement, { selected } = views;
  if (pressed(event, 'cancel') && !canvas) {
    views.select(null);
    host.focus(target.closest('.element-table') ? 'model' : 'network');
  } else if (pressed(event, 'open') && canvas) {
    if (selected) open(selected);
  } else return;
  event.preventDefault();
  event.stopPropagation();
}
