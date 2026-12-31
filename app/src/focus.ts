import { tick } from 'svelte';

/** What takes focus as the page moves it: the network, the table, the Config tab, or the page shown with no case open. */
export type Focus = 'network' | 'model' | 'config' | 'welcome';

const targets = new Map<Focus, () => void>();
// What was asked to take focus before it showed, as a case's views do while their code loads.
let pending: Focus | undefined;

/** Lets focus be moved to `target`, which shows, until the function it returns is called: for an effect of what holds it. */
export function focusable(target: Focus, focus: () => void) {
  targets.set(target, focus);
  // It takes the focus asked of it before it showed, unless the user has moved it since.
  if (pending === target) void tick().then(() => {
    if (pending !== target) return;
    pending = undefined;
    if (!document.activeElement || document.activeElement === document.body) focus();
  });
  return () => { if (targets.get(target) === focus) targets.delete(target); };
}
/** Moves focus to `target` once it shows. */
export function moveFocus(target: Focus) {
  pending = target;
  void tick().then(() => {
    const focus = targets.get(target);
    if (pending !== target || !focus) return;
    pending = undefined;
    focus();
  });
}
