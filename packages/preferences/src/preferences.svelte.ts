import type { ZodType } from 'zod';

/** One thing the browser keeps for its user. A feature declares its own; nothing here knows any of them. */
export interface Field<T> {
  readonly schema: ZodType<T>;
  readonly initial: T;
  /** `own` laid over what the site sets, where a value is more than one choice. Without it, `own` replaces it. */
  over?(site: T, own: T): T;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Fields = Readonly<Record<string, Field<any>>>;
export type Values<F extends Fields> = { readonly [K in keyof F]: F[K] extends { readonly initial: unknown; readonly schema: ZodType<infer T> } ? T : never };

export interface Preferences<F extends Fields> {
  /** Every field as it stands. Reading one follows only that one. */
  readonly value: Values<F>;
  /** What the site and the fields themselves give, which a reset returns to. */
  readonly base: Values<F>;
  /** What this browser chose, and nothing else. */
  readonly own: Partial<Values<F>>;
  /** Why the last change was not kept. */
  readonly issue: string;
  /** Whether `key` holds anything but its default. */
  modified(key: keyof F): boolean;
  /** Keeps `values`. One set back to its default is no longer this browser's own; one its schema refuses throws. */
  set(values: Partial<Values<F>>): void;
  reset(keys: readonly (keyof F)[]): void;
  /** A copy to edit, which changes nothing until it is applied. */
  draft(): Draft<F>;
}
export interface Draft<F extends Fields> extends Preferences<F> {
  /** Whether applying it would change anything. */
  readonly changed: boolean;
  apply(): void;
}

const storageKey = 'gridkit.preferences';
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function stored(storage: Pick<Storage, 'getItem'>): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(storage.getItem(storageKey) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch { return {}; }
}

interface Kept<F extends Fields> { own: Partial<Values<F>>; keep(own: Partial<Values<F>>): string }

function preferencesOf<F extends Fields>(fields: F, site: () => Partial<Values<F>>, { own: initial, keep }: Kept<F>): Preferences<F> & { replace(own: Partial<Values<F>>): void } {
  type Key = keyof F & string;
  let own = $state.raw(initial), issue = $state('');
  const value = {} as { -readonly [K in keyof F]: Values<F>[K] }, base = {} as typeof value;
  for (const key of Object.keys(fields) as Key[]) {
    const { initial, over } = fields[key]!;
    const lay = (under: Values<F>[Key], values: Partial<Values<F>>) => !Object.hasOwn(values, key) ? under
      : over ? over(under, values[key]) as Values<F>[Key] : values[key]!;
    // A setting changed draws again only what reads it, not everything that reads any setting.
    const given = $derived(lay(initial as Values<F>[Key], site())), held = $derived(lay(given, own));
    Object.defineProperty(base, key, { enumerable: true, get: () => given });
    Object.defineProperty(value, key, { enumerable: true, get: () => held });
  }
  function replace(next: Partial<Values<F>>) {
    // In the fields' own order, so the same choices made in another order are the same.
    own = Object.fromEntries((Object.keys(fields) as Key[]).flatMap(key =>
      Object.hasOwn(next, key) && !same(next[key], fields[key]!.over ? fields[key]!.initial : base[key]) ? [[key, next[key]]] : [])) as Partial<Values<F>>;
    issue = keep(own);
  }
  return {
    value, base, replace,
    get own() { return own; },
    get issue() { return issue; },
    modified: key => Object.hasOwn(own, key) && !same(value[key], base[key]),
    set(values) {
      replace({ ...own, ...Object.fromEntries(Object.entries(values).map(([key, next]) => [key, fields[key]!.schema.parse(next)])) });
    },
    reset(keys) {
      const next = { ...own };
      for (const key of keys) delete next[key];
      replace(next);
    },
    draft() {
      const from = own;
      const draft = preferencesOf(fields, site, { own: from, keep: () => '' });
      return Object.defineProperties({ apply: () => replace(draft.own) }, {
        ...Object.getOwnPropertyDescriptors(draft),
        changed: { get: () => !same(draft.own, from) },
      }) as unknown as Draft<F>;
    },
  };
}

/**
 * What the browser keeps of `fields`, over what the site sets for them. A stored value its field cannot read is dropped, and the
 * rest are kept.
 */
export function createPreferences<F extends Fields>(fields: F, storage: Pick<Storage, 'getItem' | 'setItem'>,
  site: () => Partial<Values<F>> = () => ({})): Preferences<F> {
  const read = (): Record<string, unknown> => Object.fromEntries(Object.entries(stored(storage)).flatMap(([key, value]) => {
    const parsed = Object.hasOwn(fields, key) ? fields[key]!.schema.safeParse(value) : undefined;
    return parsed?.success ? [[key, parsed.data]] : [];
  }));
  let saved = read() as Partial<Values<F>>;
  return preferencesOf(fields, site, {
    own: saved,
    keep(own) {
      const changed = Object.keys(fields).filter(key => !same(own[key], saved[key]));
      if (!changed.length) return '';
      // Another page may have kept other choices since, so only those changed here are written over what is there.
      const kept = read();
      for (const key of changed) if (Object.hasOwn(own, key)) kept[key] = own[key]; else delete kept[key];
      try { storage.setItem(storageKey, JSON.stringify(kept)); saved = own; return ''; }
      catch { return 'Settings applied but could not be saved.'; }
    },
  });
}
