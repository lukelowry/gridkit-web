import { expect, it } from 'vitest';
import { Models, modelsSchema } from './models.js';

const entry = { name: 'external', description: 'External signal' };
const model = { class: 'NewDevice', description: 'A new device', buses: [], inputs: [entry], outputs: [], parameters: [],
  monitors: [{ ...entry, units: '' }], initial_values: [] };

it('indexes the manifest\'s rows and freezes their nested metadata', () => {
  const info = modelsSchema.parse([model]);
  const models = new Models(info);
  expect(models.get('NewDevice')).toBe(info[0]);
  expect([...models]).toEqual([model]);
  expect(models.get('absent')).toBeUndefined();
  expect(modelsSchema.parse([{ ...model, monitors: [{ ...entry, units: '-' }] }])).toEqual(info);
  expect(Object.isFrozen(models.get('NewDevice')!.monitors[0])).toBe(true);
});

it('rejects an empty inventory, duplicate classes and ambiguous native ports', () => {
  for (const models of [[], [model, model], [{ ...model, outputs: [entry] }], [{ ...model, monitors: [entry] }]])
    expect(modelsSchema.safeParse(models).success).toBe(false);
});
