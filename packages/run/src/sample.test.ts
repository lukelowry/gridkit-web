// @vitest-environment node
import { recordingName } from 'case';
import { testDocument } from 'formats/test/inputs.ts';
import { testModels } from 'formats/test/models.ts';
import { parseCase } from 'formats/test/files.ts';
import small from 'formats/test/small.case.json';
import { loadTestLatkit } from 'solver/test/latkit.ts';
import { beforeAll, expect, it } from 'vitest';
import { sampleRecording } from './sample.js';

beforeAll(loadTestLatkit);

it('records every bus of a case, and a band of them, without a run', () => {
  const document = testDocument(parseCase(JSON.stringify(small)), testModels), { quantity, band, source } = sampleRecording(document);
  expect([source.name, quantity.scope, quantity.count]).toEqual([recordingName, 'Bus', document.ids('buses').length]);
  expect(quantity.table.ids).toEqual(document.ids('buses'));
  expect([...band.groups[0]!.columns]).toEqual([...quantity.columns]);
  source.destroy();
});
