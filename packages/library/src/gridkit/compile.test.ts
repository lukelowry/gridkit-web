import { expect, it } from 'vitest';
import ieee39 from '../../../../library/IEEE39.case.json';
import wecc240 from '../../../../library/WECC240.case.json';
import { createCase, parseCase } from '../case.js';
import { CaseDocument } from '../document.js';
import { compile, defaultStudy, solverFile } from './index.js';

for (const fixture of [ieee39, wecc240]) it(`${fixture.header.case_name}: a compiled case keeps its native connections and values`, async () => {
  const document = new CaseDocument(parseCase(JSON.stringify(fixture)));
  const original = document.export(), { channels, file } = compile(document, []);
  const text = await file.open().text(), captured = parseCase(text);
  for (const collection of ['buses', 'devices', 'signals'] as const) {
    const native = (rows: readonly unknown[]) => rows.map(row => {
      // GridKit is told what to record and what to call it; geographic placement is presentation data.
      const { $ui, extension, mon, name, ...value } = row as Record<string, unknown>;
      return value;
    });
    expect(native(captured[collection]!)).toEqual(native(original[collection]!));
  }
  expect(text).not.toContain('$ui');
  // GridKit's real and integer fields stay what its parser expects.
  expect(text).toMatch(/"kv":\d+\.\d/);
  expect(channels.filter(channel => channel.output === 'Vm')).toHaveLength(fixture.buses.length);
  expect(new Set(channels.map(channel => channel.column)).size).toBe(channels.length);
});

it('names each recorded output as GridKit names its column, under Bus for every bus class', async () => {
  const document = new CaseDocument({ ...createCase(), buses: [
    { class: 'Bus', number: 1, name: '', params: {} },
    { class: 'BusInfinite', number: 2, name: '', params: {} },
  ] });
  const { channels, file } = compile(document, []);
  expect(channels.map(channel => channel.column)).toEqual(['Bus_1_Va', 'Bus_1_Vm', 'Bus_2_Va', 'Bus_2_Vm']);
  const buses = JSON.parse(await file.open().text()).buses;
  expect(buses.map((bus: { name: string; mon: string[] }) => [bus.name, bus.mon])).toEqual([['1', ['Va', 'Vm']], ['2', ['Va', 'Vm']]]);
});

it('records what the views read of the elements they name, and only outputs their models have', async () => {
  const document = new CaseDocument(parseCase(JSON.stringify(ieee39)));
  const { channels, file } = compile(document,
    [{ collection: 'devices', class: 'Branch', output: 'p1' }, { collection: 'devices', class: 'Branch', output: 'nothing' }]);
  const branches = ieee39.devices.filter(row => row.class === 'Branch');
  expect(channels.filter(channel => channel.output === 'p1').map(channel => channel.element.id).sort())
    .toEqual(document.rows('devices').filter(row => row.value.class === 'Branch').map(row => row.ref.id).sort());
  expect(channels.filter(channel => channel.output === 'p1')).toHaveLength(branches.length);
  expect(channels.some(channel => channel.output === 'nothing')).toBe(false);
  // A machine reads no branch's output.
  const devices = JSON.parse(await file.open().text()).devices as { class: string; mon: string[] }[];
  expect(devices.filter(row => row.class === 'Genrou').every(row => !row.mon.includes('p1'))).toBe(true);
});

it('names the case file for its document and what is recorded of it, so another run of the same case sends nothing new', () => {
  const document = new CaseDocument(parseCase(JSON.stringify(ieee39))), first = compile(document, []);
  expect(first.file.name).toMatch(/^[0-9a-f-]{36}\.case\.json$/);
  expect(compile(document, [])).toBe(first);
  // GridKit reads what to record from the case file, so another recording is another file; so is another case.
  expect(compile(document, [{ collection: 'devices', class: 'Branch', output: 'p1' }]).file.name).not.toBe(first.file.name);
  expect(compile(new CaseDocument(parseCase(JSON.stringify(ieee39))), []).file.name).not.toBe(first.file.name);
});

it('refuses identifiers a recording cannot hold', () => {
  const value = parseCase(JSON.stringify(ieee39));
  const document = new CaseDocument({ ...value, devices: value.devices.map(row =>
    row.class === 'Genrou' ? { ...row, id: 'a,b' } : row) });
  expect(() => compile(document, [])).toThrow('a,b');
});

it('makes a study the solver file of a run: its files by name, fixed as it is asked for', () => {
  const study = defaultStudy(), solver = solverFile(study, { case: 'a.case.json' });
  study.tmax = 99;
  expect(solver).toMatchObject({ tmax: 10, events: [], system_model_file: 'a.case.json' });
  expect(solver).not.toHaveProperty('state_file');
  expect(solverFile(study, { case: 'a.case.json', state: 'a.state.json' })).toMatchObject({ system_model_file: 'a.case.json', state_file: 'a.state.json' });
});

it('lets IDA take as many steps as it needs unless the study sets a limit', () => {
  const files = { case: 'a.case.json' };
  expect(solverFile(defaultStudy(), files)).toMatchObject({ max_steps: Number.MAX_SAFE_INTEGER, rel_tol: 1e-5, abs_tol: 1e-5 });
  expect(solverFile({ ...defaultStudy(), max_steps: 5, rel_tol: 1e-3 }, files)).toMatchObject({ max_steps: 5, rel_tol: 1e-3 });
  expect(solverFile({ ...defaultStudy(), rel_tol: undefined, abs_tol: undefined, max_steps: undefined }, files))
    .toMatchObject({ max_steps: Number.MAX_SAFE_INTEGER, rel_tol: 1e-5, abs_tol: 1e-5 });
  expect(solverFile({ ...defaultStudy(), max_steps: 0 }, files).max_steps).toBe(0);
});
