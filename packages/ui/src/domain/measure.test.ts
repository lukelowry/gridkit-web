import { expect, it } from 'vitest';
import { affine, defaultBand, deviates, fieldOf, flowReach, flowSign, leastSpan, measureOf, measureUnit, outputMeasure, percentable, rateable, referenced, referenceField, type Basis } from './measure.js';

it('names one sampled field for each measure, and reads it back', () => {
  for (const basis of ['value', 'change', 'percent', 'rate'] as Basis[]) expect(measureOf(fieldOf({ output: 'Vm', basis }))).toEqual({ output: 'Vm', basis });
  expect(fieldOf({ output: 'Vm', basis: 'value' })).toBe('Vm');
  expect(fieldOf({ output: 'Vm', basis: 'change' })).toBe('Vm~change');
  expect(fieldOf({ output: 'Vm', basis: 'rate' })).toBe('Vm~rate');
  expect(referenceField('Vm')).toBe('Vm~from');
});

it('takes every basis as an offset and a positive scale, so a summary keeps its order', () => {
  const at = (basis: Basis, reference: number, value: number) => { const { offset, scale } = affine(basis, reference); return (value - offset) * scale; };
  expect(at('value', 2, 3)).toBe(3);
  expect(at('change', 2, 3)).toBe(1);
  expect(at('percent', 2, 3)).toBe(50);
  // A negative reference still scales positively: a rise reads as a rise.
  expect(at('percent', -2, -1)).toBe(50);
  expect(affine('percent', -2).scale).toBeGreaterThan(0);
  expect(at('percent', 0, 3)).toBeNaN();
  // A rate is a column of its own, read as it is, from no reference.
  expect(at('rate', 2, 3)).toBe(3);
  expect((['value', 'change', 'percent', 'rate'] as Basis[]).filter(referenced)).toEqual(['change', 'percent']);
});

it('keeps a change in its unit, a percent in its own and a rate per second; an angle has no percent, nor a derived output a rate', () => {
  expect(measureUnit('p.u.', 'change')).toBe('p.u.');
  expect(measureUnit('p.u.', 'percent')).toBe('%');
  expect(measureUnit('p.u.', 'rate')).toBe('p.u./s');
  expect(percentable('rad')).toBe(false);
  expect(percentable('p.u.')).toBe(true);
  expect(rateable('Vm', 'p.u.')).toBe(true);
  expect(rateable('Va', 'rad')).toBe(false);
  expect(rateable('busFrequency', 'Hz')).toBe(false);
});

it('gives every deviation a band, from the output where it has its own', () => {
  expect(defaultBand({ output: 'Vm', basis: 'change' })).toBe(0.1);
  expect(defaultBand({ output: 'omega', basis: 'percent' })).toBe(5);
  expect(defaultBand({ output: 'omega', basis: 'change' })).toBe(1);
  expect(defaultBand({ output: 'omega', basis: 'rate' })).toBe(1);
  // An output that rests at zero reads as a change does.
  expect(defaultBand({ output: 'frequencyDeviation', basis: 'value' })).toBe(0.2);
  expect(deviates({ output: 'frequencyDeviation', basis: 'value' })).toBe(true);
  expect(deviates({ output: 'busFrequency', basis: 'value' })).toBe(false);
  expect(deviates({ output: 'Vm', basis: 'rate' })).toBe(true);
});

it('plots at least a tenth of the band the network colors across, and fits an output of unknown scale as closely as it lies', () => {
  expect(leastSpan({ output: 'Vm', basis: 'change' })).toBeCloseTo(0.01);
  // As recorded, a value spans what a change of it does.
  expect(leastSpan({ output: 'Vm', basis: 'value' })).toBe(leastSpan({ output: 'Vm', basis: 'change' }));
  expect(leastSpan({ output: 'Vm', basis: 'percent' })).toBe(1);
  expect(leastSpan({ output: 'omega', basis: 'value' })).toBeNull();
  expect(leastSpan({ output: 'busFrequency', basis: 'value' })).toBeCloseTo(0.02);
  expect(leastSpan({ output: 'Va', basis: 'percent' })).toBeNull();
});

it('moves comets at full speed from a branch power its own, from any deviation its band, and from nothing else', () => {
  expect(flowReach({ output: 'p1', basis: 'value' })).toBe(flowReach({ output: 'p2', basis: 'value' }));
  expect(flowReach({ output: 'p1', basis: 'value' })).toBeGreaterThan(0);
  expect(flowReach({ output: 'omega', basis: 'value' })).toBeUndefined();
  expect(flowReach({ output: 'Vm', basis: 'change' })).toBe(defaultBand({ output: 'Vm', basis: 'change' }));
  expect(flowReach({ output: 'dissipatingEnergy', basis: 'value' })).toBe(defaultBand({ output: 'dissipatingEnergy', basis: 'value' }));
  expect(flowReach({ output: 'loss', basis: 'value' })).toBeUndefined();
});

it('runs comets against what an output into a branch\'s from bus measures', () => {
  expect(['p1', 'q1', 'ir1', 'ii1', 'p2', 'q2', 'im1', 'dissipatingEnergy'].map(flowSign)).toEqual([-1, -1, -1, -1, 1, 1, 1, 1]);
});

it('reads the same GridKit output of a state and of a run', () => {
  expect(outputMeasure('state.Vm')).toEqual({ output: 'Vm', basis: 'value' });
  expect(outputMeasure('sim.Vm~change')).toEqual({ output: 'Vm', basis: 'change' });
  expect(outputMeasure('params.kv')).toEqual({ output: 'params.kv', basis: 'value' });
});
