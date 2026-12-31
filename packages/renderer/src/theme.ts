import { record } from 'formats';
import type { Theme } from 'latkit';

export type ThemeOptions = Exclude<Theme, string>;

/** Theme groups inherit independently, just as options inherit within each group in latkit. */
export function mergeTheme(base: ThemeOptions, own: ThemeOptions | Record<string, unknown>): ThemeOptions {
  function merge(before: unknown, after: unknown): unknown {
    const group = record(after);
    if (!group || Object.hasOwn(group, 'units')) return after;
    const result: Record<string, unknown> = { ...record(before) };
    for (const [key, value] of Object.entries(group)) result[key] = merge(result[key], value);
    return result;
  }
  return merge(base, own) as ThemeOptions;
}
