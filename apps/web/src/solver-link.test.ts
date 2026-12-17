import { expect, it } from 'vitest';
import { solverLink } from './solver-link.js';

const link = (path: string) => solverLink(new URL('https://app.test/viewer/#solver=' + encodeURIComponent(path)));

it('prefills a solver URL on this site without loading it', () => {
  expect(link('/engines/lab/')?.href).toBe('https://app.test/engines/lab/');
});

it.each(['', 'short', '//other.test/x', '/\\other.test/x', '//u:p@app.test/x', '/x?query', '/x#fragment'])(
  'ignores an invalid solver path %s', path => expect(link(path)).toBeUndefined(),
);
