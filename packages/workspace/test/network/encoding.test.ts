import { describe, expect, it } from 'vitest';
import { encodingOf, nodeOf } from '../../src/network/encoding.js';
import { optionValue } from '../../src/network/marks.js';
import { numericConstraint, numericIssue } from '../../src/network/numeric.js';

describe('encodings preserve latkit values', () => {
  it('round-trips scalar, compound and field values, with every domain latkit takes', () => {
    const cases = [
      ['color', 'color', { colormap: 'viridis', value: '$params.kv', domain: [69, 765] }],
      ['color', 'color', { colormap: 'rdbu', value: '$mon.Vm', domain: 'all' }],
      ['color', 'color', { colormap: 'rdbu', value: '$mon.Vm~change', domain: [-0.1, 0.1] }],
      ['color', 'color', { colormap: { kind: 'sequential', colors: [[0, '#185e9c'], [1, '#860f27']] }, value: '$params.kv', domain: [60, 800] }],
      // The network's palette of a kind.
      ['color', 'color', { colormap: { kind: 'diverging' }, value: '$mon.Vm~change', domain: [-0.1, 0.1] }],
      // How far a change goes either way.
      ['color', 'color', { colormap: { kind: 'sequential' }, value: { abs: ['$mon.Vm~change'] }, domain: [0, 0.1] }],
      // A change whose bounds fit the values, with zero in the middle.
      ['color', 'color', { colormap: { kind: 'diverging' }, value: '$mon.Vm~change', domain: 'all', center: 0 }],
      ['color', 'color', { colormap: 'rdbu', value: '$mon.Vm~change', center: 0 }],
      ['color', 'color', '#123456'],
      ['radius', 'number', { scale: [3, 12], value: '$params.kv' }],
      // How far a deviation goes either way.
      ['width', 'number', { scale: [1, 6], value: { abs: ['$mon.p1~change'] }, domain: [0, 1] }],
      ['radius', 'number', '$params.kv'],
      // Comets either way along a stroke, or back along it.
      ['flow', 'speed', { scale: [60, -60], value: '$mon.p1', domain: [-2, 2] }],
      ['flow', 'speed', { scale: [-60, 60], value: '$mon.p1', domain: 'all' }],
      ['flow', 'speed', { scale: [-60, 60], value: '$mon.p1', center: 0 }],
      ['radius', 'number', 7],
      ['label.text', 'label', '$number'],
      ['label', 'label', null],
    ] as const;
    for (const [name, control, value] of cases) {
      const encoding = encodingOf(value, control);
      expect(encoding.kind).not.toBe('formula');
      expect(optionValue(name, nodeOf(encoding))).toEqual(value);
    }
    expect(encodingOf(undefined, 'color')).toEqual({ kind: 'inherit' });
    expect(nodeOf({ kind: 'inherit' })).toBeUndefined();
  });
  it('keeps anything else as a formula, whole, so no reading loses its meaning', () => {
    const cases = [
      [{ field: 'params.kv', from: ['other', 'Bus'] }, 'number'],
      [{ scale: [3, 12], value: '$params.kv', clamp: false }, 'number'],
      [{ text: '$name', font: 'Custom Font' }, 'label'],
      [{ colormap: 'rdbu', value: { abs: { sub: ['$mon.Vm', 1] } } }, 'color'],
      [{ colormap: 'rdbu', value: '$mon.Vm~change', center: 0, exponent: 0.5 }, 'color'],
      [{ scale: [1, 6], value: '$mon.Vm', center: '1' }, 'number'],
      [{ fallback: ['$params.kv', 0] }, 'number'],
      ['$params.kv', 'color'],
      ['#123456', 'number'],
    ] as const;
    for (const [value, control] of cases) {
      const encoding = encodingOf(value, control);
      expect(encoding).toEqual({ kind: 'formula', node: value });
      expect(nodeOf(encoding)).toBe(value);
    }
  });
  it('spans the values shown where latkit is given no domain', () => {
    expect(encodingOf({ scale: [3, 12], value: '$params.kv' }, 'number'))
      .toEqual({ kind: 'scale', field: 'params.kv', magnitude: false, scale: [3, 12], domain: 'shown', center: null });
    expect(encodingOf({ colormap: 'viridis', value: { abs: ['$mon.Vm~change'] } }, 'color'))
      .toEqual({ kind: 'colormap', field: 'mon.Vm~change', magnitude: true, colormap: 'viridis', domain: 'shown', center: null });
    expect(nodeOf({ kind: 'colormap', field: 'params.kv', magnitude: false, colormap: 'viridis', domain: 'shown', center: null }))
      .toEqual({ colormap: 'viridis', value: '$params.kv' });
  });
  it('rejects reversed domains', () => {
    const scale = { kind: 'scale' as const, field: 'params.kv', magnitude: false, scale: [3, 12] as [number, number], center: null };
    expect(() => nodeOf({ ...scale, domain: [765, 69] })).toThrow('maximum');
  });
  it('rejects negative dimensions without restricting signed elevation or reversed output ranges', () => {
    expect(() => nodeOf({ kind: 'fixed', value: -5 }, 'nonnegative')).toThrow('at least 0');
    expect(nodeOf({ kind: 'fixed', value: -5 })).toBe(-5);
    const scale = { kind: 'scale' as const, field: 'params.kv', magnitude: false, scale: [12, 3] as [number, number], domain: 'shown' as const, center: null };
    expect(nodeOf(scale, 'nonnegative')).toMatchObject({ scale: [12, 3] });
    expect(() => nodeOf({ ...scale, scale: [12, -1] }, 'nonnegative')).toThrow('at least 0');
  });
  it('validates nonnegative radii while permitting signed elevation', () => {
    const limit = numericConstraint('radius');
    expect(nodeOf({ kind: 'fixed', value: 0 }, limit)).toBe(0);
    expect(numericIssue({ scale: [-1, 10], value: '$params.kv' }, limit)).toContain('at least 0');
    expect(numericIssue(-10, numericConstraint('elevation'))).toBeNull();
  });
});
