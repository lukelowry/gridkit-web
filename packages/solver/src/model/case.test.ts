import { decode } from '@msgpack/msgpack';
import { describe, expect, it } from 'vitest';
import fixture from '../../test/small.case.json';
import { compile } from '../../test/compile.js';

describe('case files', () => {
  it('preserves native values and does not emit 64-bit integer tags', () => {
    const value = { ...fixture, params: { signed: -1, large: 4294967297 } };
    const [, data] = decode(compile('case', value)) as Uint8Array[];
    expect(decode(data!, { useBigInt64: true })).toEqual(value);
  });

  it('refuses output paths before packing', () => {
    expect(() => compile('case', { ...fixture, monitors: [{ file_name: 'output.csv' }] })).toThrow('output files');
  });
});
