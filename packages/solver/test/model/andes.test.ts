import { expect, it } from 'vitest';
import { caseModels, caseReader, Models, openDocument } from 'solver';
import { testModels } from '../models.js';

const registry = new Models([
  { ...testModels.get('Branch')!, class: 'Line', monitors: [] },
  { ...testModels.get('Genrou')!, class: 'GENROU' },
], 'test/andes');
const models = caseModels('andes', registry);
const source = {
  _config: [{ section: 'System', key: 'freq', value: 50 }],
  Bus: [{ idx: 'west', Vn: 110 }, { idx: 42, Vn: 230 }],
  Line: [{ idx: 9, bus1: 'west', bus2: 42, x: .3, tap: 1.2 }],
  GENROU: [{ idx: 'G', bus: 42, gen: 1 }],
  Output: [{ model: 'GENROU' }],
};
const file = (value: unknown) => new File([JSON.stringify(value)], 'grid.andes.json');

it('projects native IDs for the map and leaves the solver input independent of the selection', async () => {
  const { document, input } = await openDocument(caseReader, file(source), models);
  expect(registry.get('Line')).toBeDefined();
  expect(models.get('Branch')).toBeDefined();
  expect(document.details).toMatchObject({ name: 'grid', baseHz: 50 });
  expect(document.rows('devices')[0]!.value).toMatchObject({ class: 'Branch', id: 'Line:9', params: { X: .3, ratio: 1.2 } });
  expect(caseReader.caseIssues(document)).toEqual([]);
  const { channels, monitored_variables } = caseReader.recording(document, [{ collection: 'buses', output: 'Vr' }]);
  expect(channels.map(c => c.column)).toContain('GENROU_GENROU:G_omega');
  expect(monitored_variables).toEqual({ Bus: { '*': ['Va', 'Vm', 'Vr'] }, GENROU: { '*': ['omega'] } });
  expect(new TextDecoder().decode(input)).toBe(JSON.stringify(source));
});

it('includes only referenced time series and never resolves a path from a native file', async () => {
  const data = new File(['t,v\n0,1\n'], 'input.csv');
  const open = (path: string) => openDocument(caseReader, file({ ...source, TimeSeries: [{ idx: 1, path }] }), models,
    [data, new File(['ignore'], 'other.csv')]);
  const { input } = await open(data.name);
  expect(JSON.parse(new TextDecoder().decode(input))._files).toEqual({ 'input.csv': btoa(await data.text()) });
  await expect(open('../input.csv')).rejects.toThrow('Open ../input.csv with the ANDES case');
});

it('reads missing optional values as exported by ANDES without rewriting text', async () => {
  const input = '{"Bus":[{"idx":10,"name":"NaN"}],"GENROU":[{"idx":1,"bus":10,"coi":NaN}]}';
  const opened = await openDocument(caseReader, new File([input], 'motor.json'), models);
  expect(JSON.parse(new TextDecoder().decode(opened.input))).toMatchObject({ Bus: [{ name: 'NaN' }], GENROU: [{ coi: null }] });
});
