import type { IconName } from './icons.js';

interface Item {
  readonly label: string;
  readonly detail?: string;
  readonly icon?: IconName;
  readonly disabled?: boolean;
  readonly busy?: boolean;
}

/** Something a menu does. */
export interface MenuCommand extends Item {
  readonly popup?: 'dialog';
  /** One of a choice: checked once chosen, the others of its group unchecked. */
  readonly checked?: boolean;
  readonly keys?: { readonly shown: string; readonly aria: string } | undefined;
  readonly run: () => void;
}

/** A menu within a menu, opened beside its row. */
export interface Submenu extends Item { readonly groups: MenuGroups }

/** Commands are shared by context menus and header menus; presentation owns focus and dismissal. */
export type MenuItem = MenuCommand | Submenu;
export type MenuGroups = readonly (readonly MenuItem[])[];
