/** Tells a form that the field `key` holds something it cannot keep, as `message`, or without one that it does no more. */
export type Issue = (key: string, message?: string) => void;

const number = (allowed: (value: number) => boolean, refusal = '') => (text: string) => {
  const value = Number(text);
  if (!Number.isFinite(value)) throw new Error('Enter a finite number.');
  if (!allowed(value)) throw new Error(refusal);
  return value;
};
/** Reads what is typed as each kind of value, or throws why it is none. */
export const parse = {
  index: number(value => Number.isInteger(value) && value >= 0, 'Enter a nonnegative integer.'),
  fraction: number(value => value >= 0 && value <= 1, 'Use a fraction from 0 to 1.'),
  size: number(value => value >= 0, 'Enter a nonnegative size.'),
  offset: number(() => true),
  color(text: string) {
    if (!CSS.supports('color', text)) throw new Error('Enter a CSS color.');
    return text;
  },
};
