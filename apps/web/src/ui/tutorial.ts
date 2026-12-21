import type { Attachment } from 'svelte/attachments';
import type { TutorialTarget, views } from 'workspace';

type Name = TutorialTarget | (typeof views)[number];
/** The controls on the page that tutorial steps are done with, shown or not. */
const controls = new Map<string, Set<HTMLElement>>();

/** Marks the control it is attached to as the one the steps that name it in `names` are done with: a view's button, its view's. */
export const tutorial = (...names: (Name | readonly Name[] | undefined)[]): Attachment<HTMLElement> => node => {
  const own = names.flat().filter(name => name !== undefined);
  for (const name of own) (controls.get(name) ?? controls.set(name, new Set()).get(name)!).add(node);
  return () => { for (const name of own) controls.get(name)?.delete(node); };
};

/**
 * The controls named `name` that show now, in the page's order: a menu's row follows the button that opened the menu, and the
 * row's own menu follows it, so the last is the one to use and the count is how far along its path that is. A menu still
 * transparent has yet to be placed.
 */
export function controlsFor(name: Name): HTMLElement[] {
  return [...controls.get(name) ?? []].filter(node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
}
