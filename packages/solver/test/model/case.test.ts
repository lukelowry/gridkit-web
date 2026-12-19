import { decode } from '@msgpack/msgpack';
import { describe, expect, it } from 'vitest';
import fixture from '../small.case.json';
import { packInput } from 'solver/messagepack';
import { createCase, parseCase } from '../../src/model/case.js';

describe('case files', () => {
  it('preserves native data', () => {
    const restored = parseCase(JSON.stringify(fixture));
    expect(restored).toEqual(fixture);
  });

  it('packs signed and large whole parameters without changing their values or using 64-bit integer tags', () => {
    const value = { ...createCase(), params: { signed: -1, large: 4294967297 } };
    expect(decode(packInput(value), { useBigInt64: true })).toEqual(value);
  });

  it('preserves absent fields', () => {
    const { signals: _signals, header, ...rest } = createCase();
    const { format_version: _version, format_revision: _revision, ...unversionedHeader } = header;
    const original = { ...rest, header: unversionedHeader };
    const restored = parseCase(JSON.stringify(original));
    expect(restored).toEqual(original);
  });

  it('refuses output paths in the model before packing it', () => {
    expect(() => parseCase(JSON.stringify({ ...fixture, monitors: [{ file_name: 'output.csv' }] }))).toThrow('output files');
  });

  it.each(['{', '{}', 'null', '[]'])('rejects an unreadable case: %s', text => {
    expect(() => parseCase(text)).toThrow();
  });

  it('creates independent cases', () => {
    const first = createCase();
    const second = createCase();
    expect(first).not.toBe(second);
    expect(first.buses).not.toBe(second.buses);
    expect(first.params).toEqual({ freq_base: 60, va_base: 100_000_000 });
    expect(first.buses).toEqual([]);
  });
});
