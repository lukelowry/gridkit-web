import { settings } from './settings.js';
import type { Preferences } from './preferences.svelte.js';

const { choice } = settings('appearance');
export const appearanceFields = {
  theme: choice('', 'Theme', ['system', 'light', 'dark'], 'system'),
  contrast: choice('', 'Contrast', ['system', 'high'], 'system'),
  motion: choice('', 'Motion', ['system', 'reduce'], 'system'),
};
export type AppearancePreferences = Preferences<typeof appearanceFields>;

/** What the page answers for the appearance: its media queries, and its tokens as colors a canvas can draw. */
interface Page {
  media(query: string): { readonly current: boolean };
  colors<Role extends string>(tokens: Readonly<Record<Role, string>>): Readonly<Record<Role, string>>;
}

/** How the page looks: what its user chose, or what their system asks for. */
export class Appearance {
  readonly theme: 'dark' | 'light' = $derived.by(() => {
    const { theme } = this.preferences.value;
    return theme === 'system' ? this.#dark.current ? 'dark' : 'light' : theme;
  });
  readonly motion: 'reduce' | 'full' = $derived.by(() => this.preferences.value.motion === 'reduce' || this.#still.current ? 'reduce' : 'full');
  readonly contrast: 'high' | 'normal' = $derived.by(() =>
    this.preferences.value.contrast === 'high' || this.#contrast.current || this.#forced.current ? 'high' : 'normal');
  #dark; #still; #contrast; #forced;

  constructor(private preferences: AppearancePreferences, private page: Page) {
    this.#dark = page.media('(prefers-color-scheme: dark)');
    this.#still = page.media('(prefers-reduced-motion: reduce)');
    this.#contrast = page.media('(prefers-contrast: more)');
    this.#forced = page.media('(forced-colors: active)');
  }

  /** The page's tokens as colors, by the role each has: read again when the theme or contrast changes. */
  colors<Role extends string>(tokens: Readonly<Record<Role, string>>): Readonly<Record<Role, string>> {
    void this.theme; void this.contrast;
    return this.page.colors(tokens);
  }
}
