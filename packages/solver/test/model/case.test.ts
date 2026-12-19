import { describe, expect, it } from 'vitest';
import fixture from '../small.case.json';
import { createCase, parseCase } from '../../src/model/case.js';


describe('case files', () => {
  it('preserves native data', () => {
    const restored = parseCase(JSON.stringify(fixture));
    expect(restored).toEqual(fixture);
  });

  it('preserves absent fields', () => {
    const { signals: _signals, header, ...rest } = createCase();
    const { format_version: _version, format_revision: _revision, ...unversionedHeader } = header;
    const original = { ...rest, header: unversionedHeader };
    const restored = parseCase(JSON.stringify(original));
    expect(restored).toEqual(original);
  });

  it('refuses output paths in the model before sending the original bytes to a solver', () => {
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
