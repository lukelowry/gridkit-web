import { expect, it } from 'vitest';
import { fileName } from '../src/downloads.js';

it('names files as any file system takes them', () => {
  expect(fileName(' North: 230/115 kV ')).toBe('North_ 230_115 kV');
  expect(fileName('  ')).toBe('untitled');
});
