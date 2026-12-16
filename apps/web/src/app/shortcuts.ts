import { shortcuts, type ShortcutId, type Workspace } from '@gridkit/workspace';

/** Whether `event` is the key `id` names, with no modifier held. */
function matchesShortcut(event: KeyboardEvent, id: ShortcutId): boolean {
  return !event.isComposing && !event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey &&
    !event.getModifierState('AltGraph') && event.key === shortcuts[id];
}
/** Keys that act on the workspace rather than on a control. */
export function shortcutKey(workspace: Workspace, event: KeyboardEvent) {
  if (workspace.view === 'solver') return;
  if (!workspace.session?.case || !workspace.interactive || event.defaultPrevented || event.isComposing || document.querySelector('[popover="auto"]:popover-open')) return;
  const target = event.target;
  if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), dialog, [role="dialog"], [role="separator"]')) return;
  if (!(target instanceof Element) || !target.closest('.view-pane:not([hidden])') || event.repeat) return;
  if (matchesShortcut(event, 'cancel')) {
    if (target instanceof HTMLCanvasElement) return;
    event.preventDefault(); event.stopPropagation();
    workspace.choose(null);
    workspace.focusView();
  } else if (matchesShortcut(event, 'open') && target instanceof HTMLCanvasElement) {
    event.preventDefault(); event.stopPropagation();
    if (workspace.selected) workspace.openElement(workspace.selected);
  }
}
