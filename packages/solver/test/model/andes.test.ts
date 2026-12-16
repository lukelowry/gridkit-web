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

it('projects native IDs for the map and compiles the original records with selected channels', async () => {
  const { document, write } = await openDocument(caseReader, file(source), models);
  expect(registry.get('Line')).toBeDefined();
  expect(models.get('Branch')).toBeDefined();
  expect(document.details).toMatchObject({ name: 'grid', baseHz: 50 });
  expect(document.rows('devices')[0]!.value).toMatchObject({ class: 'Branch', id: 'Line:9', params: { X: .3, ratio: 1.2 } });
  expect(caseReader.caseIssues(document)).toEqual([]);
  const { channels } = caseReader.compile(document, [{ collection: 'buses', output: 'Vr' }]);
  expect(channels.map(c => c.column)).toContain('GENROU_GENROU:G_omega');
  const compiled = JSON.parse(await (await write!(channels)).text());
  expect(compiled).toEqual({ ...source, Output: [
    { model: 'Bus', dev: 'west', varname: 'Vr' }, { model: 'Bus', dev: 42, varname: 'Vr' },
    { model: 'GENROU', dev: 'G', varname: 'omega' },
  ] });
});

it('includes only referenced time series and never resolves a path from a native file', async () => {
  const data = new File(['t,v\n0,1\n'], 'input.csv');
  const open = (path: string) => openDocument(caseReader, file({ ...source, TimeSeries: [{ idx: 1, path }] }), models,
    [data, new File(['ignore'], 'other.csv')]);
  const { write } = await open(data.name);
  expect(JSON.parse(await (await write!([])).text())._files).toEqual({ 'input.csv': btoa(await data.text()) });
  const other = await open('../input.csv');
  await expect(other.write!([])).rejects.toThrow('Open ../input.csv with the ANDES case');
});

it('reads missing optional values as exported by ANDES without rewriting text', async () => {
  const input = '{"Bus":[{"idx":10,"name":"NaN"}],"GENROU":[{"idx":1,"bus":10,"coi":NaN}]}';
  const { write } = await openDocument(caseReader, new File([input], 'motor.json'), models);
  expect(JSON.parse(await (await write!([])).text())).toMatchObject({ Bus: [{ name: 'NaN' }], GENROU: [{ coi: null }] });
});
