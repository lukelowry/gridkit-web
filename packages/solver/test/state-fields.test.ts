import { expect, it } from 'vitest';
import { adapterFields } from '../tools/state-fields.ts';
import { testModels } from './models.ts';

it('selects only initial values and input and output ports for the Python adapters', () => {
  const fields = adapterFields(testModels);
  expect(fields.Branch).toEqual(['in_service', 'phase', 'tap']);
  expect(fields.Genrou).toEqual(['efd', 'speed']);
  expect(fields.FutureDevice).toEqual(['input']);
  expect(fields.LoadZIP).toEqual([]);
});
