import { expect, it, vi } from 'vitest';
import { testModels } from '../../../library/test/models.js';
import ieee39 from '../../../../library/IEEE39/IEEE39.case.json';
import { networkPlan } from '../mappings/plan.js';
import { createPreferences } from '../preferences/state.svelte.js';
import { caseSession, opening, smallCase as file } from '../../test/cases.js';
import { held } from '../ui/files.js';
import { caseDownload, stateDownload } from './downloads.js';
import { picked } from '@gridkit/library/file';
import { compile, defaultStudy } from '@gridkit/library/gridkit';
import fixture from '../../../library/test/small.case.json';

it('preserves native export formatting after a file opens', async () => {
  const session = caseSession();
  const original = JSON.stringify({ ...fixture, devices: [
    { class: 'LoadZ', id: 'load', ports: { bus: 1 }, params: { R: 1, X: 0 } },
  ] }).replace('"R":1', '"R":-1.0');
  await session.open(new File([original], 'example.case.json'));
  const { output, file } = held('application/json');
  await caseDownload(session).write(output);
  expect(await (await file).text()).toBe(original);
});

it('keeps the previous case and study when a replacement is invalid', async () => {
  const closeRun = vi.fn();
  const session = caseSession({ closeRun });
  await session.open(file());
  session.updateStudy({ ...session.study, tmax: 15 });
  const current = session.document, study = session.study;
  await expect(session.open(new File(['{'], 'invalid.json'))).rejects.toThrow();
  expect(closeRun).not.toHaveBeenCalled();
  expect(session.document).toBe(current);
  expect(session.study).toBe(study);
  expect(session.busy).toBe(false);
});

it('keeps current solver values separate from the opened case', async () => {
  const session = caseSession();
  await session.open(file());
  session.updateStudy({ ...session.study, tmax: 15 });
  expect(session.document.info.header.case_name).toBe(fixture.header.case_name);
  expect(session.study.tmax).toBe(15);
});

it('replaces an edited case and closes its run once', async () => {
  const closeRun = vi.fn();
  const session = caseSession({ closeRun });
  await session.open(file());
  session.updateStudy({ ...session.study, tmax: 15 });
  const current = session.document;
  expect(await session.open(file())).toBe(true);
  expect(session.document).not.toBe(current);
  expect(closeRun).toHaveBeenCalledOnce();
});

const own = () => new File(['{"header":{},"buses":{"1":{"Vr":1.02,"Vi":-0.1}}}'], 'example.state.json');
const peak = () => new File(['{"header":{},"buses":{"1":{"Vr":0.98,"Vi":-0.2}}}'], 'example.peak.state.json');

it('replaces a state with matching metadata and gives the solver the bytes the view reads', async () => {
  const session = caseSession();
  const opened = (voltage: string) => opening(new File([
    `{"header":{},"buses":{"1":{"Vr":${voltage},"Vi":0}}}`,
  ], 'example.state.json', { lastModified: 1000 }));
  const first = await opened('1.00'), second = await opened('0.95');
  await session.open(first.file, { states: first.states });
  for (const [state, voltage] of [[first.states[0]!, 1], [second.states[0]!, 0.95]] as const) {
    session.offerStates([state]);
    expect(session.states).toEqual([state]);
    await vi.waitFor(() => expect(session.inspected?.values.buses['1']?.Vr).toBe(voltage));
    const given = await session.state!.open();
    expect(JSON.parse(await given.text()).buses['1'].Vr).toBe(voltage);
  }
  expect(await first.states[0]!.name()).not.toBe(await second.states[0]!.name());
});

it('starts runs from the state it opens with, its own by default, reading its values behind it', async () => {
  const session = caseSession();
  const { file: opened, states } = await opening(peak(), own());
  await session.open(opened, { states });
  expect(session.file).toBe('example.case.json');
  expect(session.stem).toBe('example');
  expect(session.states.map(state => state.stem)).toEqual(['example', 'example.peak']);
  expect(session.state).toBe(states[0]);
  expect(session.inspected).toBeNull();
  await session.readState();
  await vi.waitFor(() => expect(session.inspected?.values.buses['1']).toEqual({ Vr: 1.02, Vi: -0.1 }));
  // Each state gives only the first of the case's two buses.
  expect(session.stateIssues).toEqual(['1 bus has no state.']);
  session.chooseState(states[1]!);
  expect(session.inspected).toBeNull();
  expect(session.stateIssues).toEqual([]);
  await vi.waitFor(() => expect(session.inspected?.values.buses['1']).toEqual({ Vr: 0.98, Vi: -0.2 }));
  session.chooseState(null);
  expect(session.state).toBeNull();
  expect(session.stateIssues).toEqual([]);
  session.chooseState(states[0]!);
  // Opened from no state, it starts flat until one is chosen.
  await session.open(opened, { states, state: null });
  expect(session.state).toBeNull();
  await session.close();
  expect(session.states).toEqual([]);
  expect(session.state).toBeNull();
});

it('says why a state cannot be read, and offers states given since, starting from the first', async () => {
  const session = caseSession();
  const broken = await opening(new File(['[]'], 'example.state.json'));
  await session.open(broken.file, { states: broken.states });
  await session.readState();
  await vi.waitFor(() => expect(session.stateError).toBe('state: Expected an object.'));
  expect(session.stateIssues).toEqual(['state: Expected an object.']);
  const given = (await opening(peak())).states;
  session.offerStates(given);
  expect(session.states.map(state => state.stem)).toEqual(['example', 'example.peak']);
  expect(session.state).toBe(given[0]);
  expect(session.stateError).toBe('');
  // The same file given again is offered once.
  session.offerStates(given);
  expect(session.states).toHaveLength(2);
});

it('opens with the study a solver file holds, and isolates its edits', async () => {
  const session = caseSession();
  const study = { ...defaultStudy(), tmax: 3, events: [{ type: 'fault_on' as const, time: 1, bus: 1, R: 0, X: 0.01 }] };
  await session.open(file(), { study });
  expect(session.study).toEqual(study);
  if (!Array.isArray(session.study.events)) throw new Error('Missing events');
  session.study.events[0].time = 2;
  session.resetStudy();
  expect(session.study).toEqual(study);
  expect(study.events[0]!.time).toBe(1);
});

it('closing an edited case closes its run once', async () => {
  const closeRun = vi.fn();
  const session = caseSession({ closeRun });
  await session.open(file());
  session.study.tmax = 20;
  expect(closeRun).not.toHaveBeenCalled();
  expect(session.study.tmax).toBe(20);
  expect(await session.close()).toBe(true);
  expect(closeRun).toHaveBeenCalledOnce();
  expect(session.case).toBeNull();
  expect(session.document.size).toBe(0);
  expect(session.study.tmax).toBe(10);
});

it('keeps mapping and State edits until a case change succeeds, even when reopening the same file', async () => {
  const closeRun = vi.fn();
  const session = caseSession({ models: () => testModels, closeRun });
  const { file, states } = await opening(own(), peak());
  await session.open(file, { states });
  const { mappings, stateTable } = session;
  mappings.set('buses', 'color', null);
  stateTable.set('Bus', { columns: [{ key: 'derived.busFrequency', visible: true }], widths: { name: 220 }, sort: { key: 'name', dir: 'asc' } });
  session.chooseState(states[1]!);
  await expect(session.open(new File(['{'], 'invalid.case.json'))).rejects.toThrow();
  expect(session.mappings).toBe(mappings);
  expect(session.stateTable).toBe(stateTable);
  expect(mappings.options).toEqual({ buses: { color: null } });
  expect(stateTable.get('Bus').columns[0]?.key).toBe('derived.busFrequency');

  expect(await session.open(file, { states })).toBe(true);
  expect(session.mappings.options).toEqual({});
  expect(session.stateTable.classes).toEqual({});
  // An editor from the previous case can only write into its former owner.
  mappings.set('buses', 'radius', 8);
  expect(session.mappings.options).toEqual({});
  session.mappings.set('buses', 'elevation', 1);
  session.stateTable.set('Bus', { widths: { id: 140 } });
  await session.close();
  expect(session.mappings.options).toEqual({});
  expect(session.stateTable.classes).toEqual({});
  await session.open(file);
  expect(session.mappings.options).toEqual({});
  expect(session.stateTable.classes).toEqual({});
});

it('records branch power only for the IEEE39 case that requested it', async () => {
  const session = caseSession({ models: () => testModels });
  const file = new File([JSON.stringify(ieee39)], 'IEEE39.case.json');
  await session.open(file);
  const preferences = createPreferences('{}');
  const compiled = () => compile(session.document, networkPlan({ document: session.document, layers: { mappings: session.mappings.options },
    summary: session.summary, preferences, simulation: true }).wanted);
  const baseline = compiled();
  expect(baseline.channels).toHaveLength(88);
  session.mappings.set('branches', 'color', { colormap: 'viridis', value: '$mon.p1' });
  const mapped = compiled();
  expect(mapped.channels).toHaveLength(134);
  expect(mapped.channels.filter(channel => channel.output === 'p1')).toHaveLength(46);
  expect(compiled()).toBe(mapped);
  await session.open(file);
  expect(compiled().channels.map(channel => channel.column)).toEqual(baseline.channels.map(channel => channel.column));
});

it('follows a state named by the editor and restores the imported references on reset', async () => {
  const session = caseSession(), model = file(), initial = new File(['{"header":{}}'], 'initial.json');
  const library = picked([model, initial]);
  await session.open(model, { library, path: model.name });
  const study = { state_file: './initial.json', future: { mode: 'A' } };
  session.importStudy(study);
  await session.readState();
  expect(session.state?.path).toBe(initial.name);
  expect(stateDownload(session.state!).file).toBe(initial.name);
  expect(session.inspected).not.toBeNull();
  session.chooseState(null);
  expect(session.study).toEqual({ future: { mode: 'A' } });
  session.resetStudy();
  expect(session.study).toEqual(study);
  expect(session.state?.path).toBe(initial.name);
  session.destroy();
});
