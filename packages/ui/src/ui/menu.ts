import type { IconName } from './icons.js';

/** Commands are shared by context menus and header menus; presentation owns focus and dismissal. */
interface MenuRow {
  readonly label: string;
  readonly detail?: string;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly popup?: 'dialog';
  readonly icon?: IconName;
  readonly keys?: { readonly shown: string; readonly aria: string } | undefined;
}

export type MenuItem = MenuRow & (
  | { readonly run: () => void; readonly children?: never }
  | { readonly children: readonly MenuItem[]; readonly run?: never }
);
