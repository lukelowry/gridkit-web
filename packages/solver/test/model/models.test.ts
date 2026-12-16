import { expect, it } from 'vitest';
import { Models, solverInfoSchema } from '../../src/model/models.js';

const entry = { name: 'external', description: 'External signal' };
const model = { class: 'NewDevice', description: 'A new device', buses: [], inputs: [entry], outputs: [], parameters: [],
  monitors: [{ ...entry, units: '' }], initial_values: [] };
const engine = { GridKit: 'test' };

it('indexes the image rows and freezes their nested metadata', () => {
  const info = solverInfoSchema.parse({ engine, models: [model] });
  const models = new Models(info.models);
  expect(models.get('NewDevice')).toBe(info.models[0]);
  expect([...models]).toEqual([model]);
  expect(models.get('absent')).toBeUndefined();
  expect(Object.isFrozen(models.get('NewDevice')!.monitors[0])).toBe(true);
});

it('rejects an empty inventory, duplicate classes and ambiguous native ports', () => {
  for (const models of [[], [model, model], [{ ...model, outputs: [entry] }], [{ ...model, monitors: [entry] }]])
    expect(solverInfoSchema.safeParse({ engine, models }).success).toBe(false);
});
