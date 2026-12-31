import type { Length } from 'ui';
import * as z from 'zod';
import type { Field } from './preferences.svelte.js';

/** Applies only while the setting `key` holds one of `values`. */
export interface When { readonly key: string; readonly values: readonly string[] }
/** A field its user edits: the section and group it is listed in, its name there, and the control that takes its values. */
export interface Setting<T = unknown> extends Field<T> {
  readonly section: string;
  readonly group: string;
  readonly label: string;
  readonly kind: string;
  readonly when?: When;
}

/** Whether `setting` applies while `values` hold. */
export const applies = ({ when }: Setting, values: Readonly<Record<string, unknown>>) => !when || when.values.includes(String(values[when.key]));

/** The settings of one section, by the control each takes. */
export const settings = <const Section extends string>(section: Section) => ({
  bool: (group: string, label: string, initial: boolean) => ({ section, group, label, kind: 'boolean' as const, schema: z.boolean(), initial }),
  num: (group: string, label: string, initial: number, min: number, max: number, step = 1, unit = '') =>
    ({ section, group, label, kind: 'number' as const, min, max, step, unit,
      schema: (step === 1 ? z.number().int() : z.number()).min(min).max(max), initial }),
  length: (group: string, label: string, initial: Length, min: number, max: number) =>
    ({ section, group, label, kind: 'length' as const, min, max, initial,
      schema: z.union([z.number().min(min).max(max), z.object({ units: min > 0 ? z.number().positive() : z.number().nonnegative() })]) as z.ZodType<Length> }),
  /** One of `options`, each shown by its label in `labels`, else by its own name, and under its heading in `groups`. */
  choice: <const T extends readonly [string, ...string[]]>(group: string, label: string, options: T, initial: T[number],
    labels: Partial<Record<T[number], string>> = {}, groups: Partial<Record<T[number], string>> = {}) =>
    ({ section, group, label, kind: 'choice' as const, options, labels: labels as Partial<Record<string, string>>,
      groups: groups as Partial<Record<string, string>>, schema: z.enum(options) as z.ZodType<T[number]>, initial }),
  /** A hex color, or empty for the page's own. */
  color: (group: string, label: string) =>
    ({ section, group, label, kind: 'color' as const, schema: z.string().regex(/^(|#[\da-f]{6}([\da-f]{2})?)$/i), initial: '' }),
  text: (group: string, label: string, initial = '') => ({ section, group, label, kind: 'text' as const, schema: z.string().max(200), initial }),
  /** `setting`, applied only while `key` holds one of `values`. */
  only: <S extends object>(setting: S, key: string, ...values: string[]) => ({ ...setting, when: { key, values } as When }),
});
