import type { Attachment } from 'svelte/attachments';
import type { TutorialTarget, views } from 'workspace';

type Name = TutorialTarget | (typeof views)[number];
/** The controls on the page that do each step of the tutorial, shown or not. */
const controls = new Map<string, Set<HTMLElement>>();

/** Marks the control it is attached to as one the tutorial's steps `names` are done with: a view's button does the step named for it. */
export const step = (...names: (Name | undefined)[]): Attachment<HTMLElement> => node => {
  for (const name of names) if (name) (controls.get(name) ?? controls.set(name, new Set()).get(name)!).add(node);
  return () => { for (const name of names) if (name) controls.get(name)?.delete(node); };
};

/**
 * The controls of the step `name` that show now, in the page's order: a menu's row follows the button that opened the menu, and
 * the row's own menu follows it, so the last is the one to use and the count is how far along its path that is. A menu still
 * transparent has yet to be placed.
 */
export function controlsFor(name: Name): HTMLElement[] {
  return [...controls.get(name) ?? []].filter(node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
}
