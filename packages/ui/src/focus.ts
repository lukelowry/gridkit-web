// How focus enters a panel and moves among its items, for every popover, flyout, picker, menu and tab list.

const chosen = 'button[aria-pressed="true"]:not(:disabled), input[type="radio"]:checked:not(:disabled), [role="grid"]';
const choice = 'button[data-picker-choice]:not(:disabled, [aria-disabled="true"])';
const control = 'button:not(:disabled), select:not(:disabled), input:not(:disabled), [role="grid"]';

/**
 * Moves focus into `panel`, and shows what took it. Onto `chosen`: what is chosen in it, else its first choice, else its first
 * control. Onto `first`: its first control. A panel with no control takes focus itself.
 */
export function focusWithin(panel: HTMLElement, onto: 'chosen' | 'first') {
  const visible = (selector: string) => [...panel.querySelectorAll<HTMLElement>(selector)].find(element => element.checkVisibility());
  const target = (onto === 'chosen' ? visible(chosen) ?? visible(choice) : undefined) ?? visible(control) ?? panel;
  target.focus({ preventScroll: true });
  if (target !== panel) reveal(target);
}

/**
 * Shows `target`, with the row that labels it, within what scrolls it, if it still holds focus once its panel is laid out: a
 * floating panel takes its height after it opens.
 */
export function reveal(target: HTMLElement) {
  queueMicrotask(() => {
    if (document.activeElement === target) (target.closest('label') ?? target).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}

/**
 * The item a key moves to from `index` of `count`, around the ends, and from none (-1) onto the first or last: the `keys` back
 * and forward, Home or End. Undefined for any other key, and among no items.
 */
export function rove(key: string, index: number, count: number, [back, forward]: readonly [string, string] = ['ArrowUp', 'ArrowDown']) {
  if (!count) return undefined;
  if (key === forward) return (index + 1) % count;
  if (key === back) return (Math.max(index, 0) + count - 1) % count;
  return key === 'Home' ? 0 : key === 'End' ? count - 1 : undefined;
}
