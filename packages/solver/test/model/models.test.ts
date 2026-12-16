import { expect, it } from 'vitest';
import { Models, modelsSchema } from '../../src/model/models.js';

const entry = { name: 'external', description: 'External signal' };
const model = { class: 'NewDevice', description: 'A new device', buses: [], inputs: [entry], outputs: [], parameters: [],
  monitors: [{ ...entry, units: '' }], initial_values: [] };

it('indexes the image rows and freezes their nested metadata', () => {
  const info = modelsSchema.parse([model]);
  const models = new Models(info);
  expect(models.get('NewDevice')).toBe(info[0]);
  expect([...models]).toEqual([model]);
  expect(models.get('absent')).toBeUndefined();
  expect(Object.isFrozen(models.get('NewDevice')!.monitors[0])).toBe(true);
});

it('rejects an empty inventory, duplicate classes and ambiguous native ports', () => {
  for (const models of [[], [model, model], [{ ...model, outputs: [entry] }], [{ ...model, monitors: [entry] }]])
    expect(modelsSchema.safeParse(models).success).toBe(false);
});

it('only treats separate registries as equal with the same known revision', () => {
  const first = new Models([model], 'a/gridkit');
  expect(first.equals(new Models([model], 'a/gridkit'))).toBe(true);
  expect(first.equals(new Models([model], 'a/andes'))).toBe(false);
  expect(first.equals(new Models([model], 'b/gridkit'))).toBe(false);
  expect(new Models([model]).equals(new Models([model]))).toBe(false);
});
