export type InputKind = 'index' | 'fraction' | 'size' | 'offset' | 'color' | 'visible';
export type InputIssue = (key: string, message?: string) => void;

/** The value `input` gives a setting of `kind`. `color` says whether a text is a color the page can draw. */
export function parseAppearanceValue(input: string, kind: InputKind, color: (text: string) => boolean): string | number | boolean | undefined {
  const raw = input.trim();
  if (!raw) return undefined;
  if (kind === 'color') {
    if (color(raw)) return raw;
    throw new Error('Enter a CSS color.');
  }
  if (kind === 'visible') {
    if (raw === 'true' || raw === 'false') return raw === 'true';
    throw new Error('Enter true or false.');
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error('Enter a finite number.');
  if (kind === 'index' && (!Number.isInteger(value) || value < 0)) throw new Error('Enter a nonnegative integer.');
  if (kind === 'fraction' && (value < 0 || value > 1)) throw new Error('Use a fraction from 0 to 1.');
  if (kind === 'size' && value < 0) throw new Error('Enter a nonnegative size.');
  return value;
}
