import { testDocument } from '../../../solver/test/inputs.js';
import { caseReader } from 'solver';
import { parseCase } from '../cases.js';
import { expect, it } from 'vitest';
import fixture from '../../../solver/test/small.case.json';
import { categoryExamples } from '../../src/network/numeric.js';

it('samples a device class even when its first row is beyond the collection sample limit', () => {
  const devices = [...Array.from({ length: 520 }, (_, i) => ({ ...fixture.devices[1], id: String(i) })), fixture.devices[0]];
  const document = testDocument(caseReader.network, parseCase(JSON.stringify({ ...fixture, devices })));
  expect(categoryExamples(document, { collection: 'devices', class: 'Branch' }, 'class')).toEqual(['Branch']);
});
