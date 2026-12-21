import type { Snippet } from 'svelte';
import { type IconName } from './icons.js';
import type { TutorialTarget } from './tutorial.svelte.js';

interface Item {
  readonly label: string;
  readonly detail?: string;
  /** More about it than its label and detail say, as its tooltip. */
  readonly description?: string | undefined;
  readonly icon?: IconName;
  readonly disabled?: boolean;
  /** The control a tutorial step is done with, by the name the step gives it. */
  readonly tutorial?: TutorialTarget | undefined;
}

/** Something to do, as a menu, a context menu or the welcome page offers it. */
export interface Command extends Item {
  readonly popup?: 'dialog';
  readonly busy?: boolean;
  /** A choice, or a checkbox that applies to all, some or none of a group. */
  readonly checked?: boolean | 'mixed';
  /** Leave the menu open for further selections. */
  readonly keepOpen?: boolean;
  /** Turns `checked` on and off by itself, apart from the others of its group. */
  readonly toggles?: boolean;
  /** Drawn grayed, though it still runs: what it names has no values yet. */
  readonly muted?: boolean;
  readonly keys?: { readonly shown: string; readonly aria: string } | undefined;
  readonly run: () => void;
}

/** A menu within a menu, opened beside its row. */
export interface Submenu extends Item {
  readonly groups: MenuGroups;
  readonly count?: number;
  /** Whether this branch contains a selected choice. */
  readonly selected?: boolean;
}

export type IconCommand = Command & { readonly icon: IconName };
/** A row of icon buttons. The label activates the first action. */
interface MenuActions extends Item { readonly actions: readonly IconCommand[] }
interface MenuPanel extends Item { readonly panel: Snippet; readonly width: number }

/** What a menu lists; presentation owns focus and dismissal. */
export type MenuItem = Command | Submenu | MenuPanel | MenuActions;
export type MenuGroups = readonly (readonly MenuItem[] | { readonly label: string; readonly items: readonly MenuItem[] })[];

/** The keys that act on the workspace rather than on a control. */
export const shortcuts = { cancel: 'Escape', open: 'Enter' } as const;
export type ShortcutId = keyof typeof shortcuts;
/** How a menu shows the key `id` names, and how assistive technology names it. */
export function shortcutHint(id: ShortcutId): { shown: string; aria: string } {
  const key = shortcuts[id];
  return { shown: key === 'Escape' ? 'Esc' : key, aria: key };
}
