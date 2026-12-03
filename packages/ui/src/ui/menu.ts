import type { IconName } from './icons.js';

/** Commands are shared by context menus and header menus; presentation owns focus and dismissal. */
export interface MenuItem {
  readonly label: string;
  readonly detail?: string;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly popup?: 'dialog';
  readonly icon?: IconName;
  /** One of a choice: checked once chosen, the others of its group unchecked. */
  readonly checked?: boolean;
  readonly keys?: { readonly shown: string; readonly aria: string } | undefined;
  readonly run: () => void;
}
