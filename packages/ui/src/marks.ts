import type { Attachment } from 'svelte/attachments';

/** The controls on the page that carry a mark, shown or not. */
const controls = new Map<string, Set<HTMLElement>>();

/** Marks the control it is attached to, for whoever points at controls by name. A control says only what it is. */
export const mark = (...names: readonly (string | undefined)[]): Attachment<HTMLElement> => node => {
  const own = names.filter(name => name !== undefined);
  for (const name of own) (controls.get(name) ?? controls.set(name, new Set()).get(name)!).add(node);
  return () => { for (const name of own) controls.get(name)?.delete(node); };
};

/**
 * The controls marked with any of `names` that show now, in the page's order: a menu's row follows the button that opened the menu,
 * and the row's own menu follows it, so the last is the one to use. A menu still transparent has yet to be placed.
 */
export function marked(names: readonly string[]): HTMLElement[] {
  return [...new Set(names.flatMap(name => [...controls.get(name) ?? []]))]
    .filter(node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
}
