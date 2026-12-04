import { describe, expect, it } from 'vitest';
import { encodingOf, nodeOf } from './encoding.js';
import { optionValue } from '../domain/views.js';
import { numericConstraint, numericIssue } from './numeric.js';

describe('encodings preserve latkit values', () => {
  it('round-trips scalar, compound and field values, with every domain latkit takes', () => {
    const cases = [
      ['color', 'color', { colormap: 'viridis', value: '$params.kv', domain: [69, 765] }],
      ['color', 'color', { colormap: 'rdbu', value: '$sim.Vm', domain: 'all' }],
      ['color', 'color', { colormap: 'rdbu', value: '$sim.Vm~change', domain: [-0.1, 0.1] }],
      ['color', 'color', { colormap: { kind: 'sequential', colors: [[0, '#185e9c'], [1, '#860f27']] }, value: '$params.kv', domain: [60, 800] }],
      // The network's palette of a kind.
      ['color', 'color', { colormap: { kind: 'diverging' }, value: '$sim.Vm~change', domain: [-0.1, 0.1] }],
      ['color', 'color', '#123456'],
      ['radius', 'number', { scale: [3, 12], value: '$params.kv' }],
      // How far a deviation goes either way.
      ['width', 'number', { scale: [1, 6], value: { abs: ['$sim.p1~change'] }, domain: [0, 1] }],
      ['radius', 'number', '$params.kv'],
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
      [{ colormap: 'rdbu', value: { abs: { sub: ['$sim.Vm', 1] } } }, 'color'],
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
  it('reads a speed either way: a field reaching ±its range moves at ±its speed, and anything one-sided is a formula', () => {
    const flow = { scale: [-60, 60], value: '$sim.p1', domain: [-2, 2] };
    expect(encodingOf(flow, 'speed')).toEqual({ kind: 'scale', field: 'sim.p1', scale: [-60, 60], domain: [-2, 2] });
    expect(optionValue('flow', nodeOf(encodingOf(flow, 'speed')))).toEqual(flow);
    for (const value of [12, -12, '$sim.p1']) expect(optionValue('flow', nodeOf(encodingOf(value, 'speed')))).toEqual(value);
    // A domain fitted to what is shown, or a range that does not pass through 0, would move comets where nothing flows.
    for (const value of [{ ...flow, domain: undefined }, { ...flow, domain: 'all' }, { ...flow, domain: [0, 2] }, { ...flow, scale: [0, 60] }])
      expect(encodingOf(value, 'speed').kind).toBe('formula');
  });
  it('rejects reversed domains', () => {
    const scale = { kind: 'scale' as const, field: 'params.kv', scale: [3, 12] as [number, number] };
    expect(() => nodeOf({ ...scale, domain: [765, 69] })).toThrow('maximum');
  });
  it('rejects negative dimensions without restricting signed elevation or reversed output ranges', () => {
    expect(() => nodeOf({ kind: 'fixed', value: -5 }, 'nonnegative')).toThrow('at least 0');
    expect(nodeOf({ kind: 'fixed', value: -5 })).toBe(-5);
    const scale = { kind: 'scale' as const, field: 'params.kv', scale: [12, 3] as [number, number] };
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
