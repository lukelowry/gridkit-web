import { expect, it, vi } from 'vitest';
import { CaseSession } from './session.svelte.js';
import { folderOf, serializeCase } from '@gridkit/library';
import { picked } from '@gridkit/library/file';
import { defaultStudy, stateFile } from '@gridkit/library/gridkit';
import fixture from '../../../library/test/small.case.json';

const file = () => new File([JSON.stringify(fixture)], 'example.case.json');

it('preserves native export formatting after a file opens', async () => {
  const session = new CaseSession({ stopRun: async () => {}, confirmClose: () => true });
  await session.open(new File([JSON.stringify({ ...fixture, devices: [
    { class: 'LoadZ', id: 'load', ports: { bus: 1 }, params: { R: 1, X: 0 } },
  ] })], 'example.case.json'));
  expect(serializeCase(session.document.export())).toContain('"R": 1.0');
});

it('keeps the previous case and study when a replacement is invalid or cancellation fails', async () => {
  const stopRun = vi.fn(async () => {});
  const session = new CaseSession({ stopRun, confirmClose: () => true });
  await session.open(file());
  session.updateStudy({ ...session.study, tmax: 15 });
  const current = session.document, study = session.study;
  await expect(session.open(new File(['{'], 'invalid.json'))).rejects.toThrow();
  expect(stopRun).not.toHaveBeenCalled();
  stopRun.mockRejectedValueOnce(new Error('Cancellation failed'));
  await expect(session.open(file())).rejects.toThrow('Cancellation failed');
  expect(session.document).toBe(current);
  expect(session.study).toBe(study);
  expect(session.busy).toBe(false);
});

it('keeps current solver values separate from the opened case', async () => {
  const session = new CaseSession({ stopRun: async () => {}, confirmClose: () => true });
  await session.open(file());
  expect(session.settingsChanged).toBe(false);
  session.updateStudy({ ...session.study, tmax: 15 });
  expect(session.settingsChanged).toBe(true);
  expect(session.document.info.header.case_name).toBe(fixture.header.case_name);
  expect(session.study.tmax).toBe(15);
  session.study.tmax = 10;
  expect(session.settingsChanged).toBe(false);
});

it('opens the next case directly even when the current study has changed', async () => {
  const confirmClose = vi.fn(() => false), stopRun = vi.fn(async () => {});
  const session = new CaseSession({ stopRun, confirmClose });
  await session.open(file());
  session.updateStudy({ ...session.study, tmax: 15 });
  const current = session.document;
  expect(await session.open(file())).toBe(true);
  expect(session.document).not.toBe(current);
  expect(session.settingsChanged).toBe(false);
  expect(stopRun).toHaveBeenCalledOnce();
  expect(confirmClose).not.toHaveBeenCalled();
});

/** A case opened with the states beside it, as files picked together give them. */
async function opening(...states: File[]) {
  const library = picked([file(), ...states]), { cases: [entry] } = folderOf('', await library.list(''));
  return { file: await library.read(entry!.path), states: entry!.states.map(item => stateFile(library, item)) };
}
const own = () => new File(['{"header":{},"buses":{"1":{"Vr":1.02,"Vi":-0.1}}}'], 'example.state.json');
const peak = () => new File(['{"header":{},"buses":{"1":{"Vr":0.98,"Vi":-0.2}}}'], 'example.peak.state.json');

it('replaces a state with matching metadata and gives the solver the bytes the view reads', async () => {
  const session = new CaseSession({ stopRun: async () => {}, confirmClose: () => true });
  const opened = (voltage: string) => opening(new File([
    `{"header":{},"buses":{"1":{"Vr":${voltage},"Vi":0}}}`,
  ], 'example.state.json', { lastModified: 1000 }));
  const first = await opened('1.00'), second = await opened('0.95');
  await session.open(first.file, { states: first.states });
  for (const [state, voltage] of [[first.states[0]!, 1], [second.states[0]!, 0.95]] as const) {
    session.offerStates([state]);
    expect(session.states).toEqual([state]);
    await vi.waitFor(() => expect(session.values?.buses['1']?.Vr).toBe(voltage));
    const given = await session.state!.open();
    expect(JSON.parse(await given.text()).buses['1'].Vr).toBe(voltage);
  }
  expect(await first.states[0]!.name()).not.toBe(await second.states[0]!.name());
});

it('starts runs from the state it opens with, its own by default, reading its values behind it', async () => {
  const session = new CaseSession({ stopRun: async () => {}, confirmClose: () => true });
  const { file: opened, states } = await opening(peak(), own());
  await session.open(opened, { states });
  expect(session.file).toBe('example.case.json');
  expect(session.states.map(state => state.stem)).toEqual(['example', 'example.peak']);
  expect(session.state).toBe(states[0]);
  expect(session.settingsChanged).toBe(false);
  await vi.waitFor(() => expect(session.values?.buses['1']).toEqual({ Vr: 1.02, Vi: -0.1 }));
  session.useState(states[1]!);
  expect(session.values).toBeNull();
  expect(session.settingsChanged).toBe(true);
  await vi.waitFor(() => expect(session.values?.buses['1']).toEqual({ Vr: 0.98, Vi: -0.2 }));
  session.useState(null);
  expect(session.state).toBeNull();
  expect(session.settingsChanged).toBe(true);
  session.useState(states[0]!);
  expect(session.settingsChanged).toBe(false);
  // Opened from no state, it starts flat until one is chosen.
  await session.open(opened, { states, state: null });
  expect(session.state).toBeNull();
  expect(session.settingsChanged).toBe(false);
  await session.close();
  expect(session.states).toEqual([]);
  expect(session.state).toBeNull();
});

it('says why a state cannot be read, and offers states given since, starting from the first', async () => {
  const session = new CaseSession({ stopRun: async () => {}, confirmClose: () => true });
  const broken = await opening(new File(['[]'], 'example.state.json'));
  await session.open(broken.file, { states: broken.states });
  await vi.waitFor(() => expect(session.stateError).toBe('state: Expected an object.'));
  const given = (await opening(peak())).states;
  session.offerStates(given);
  expect(session.states.map(state => state.stem)).toEqual(['example', 'example.peak']);
  expect(session.state).toBe(given[0]);
  expect(session.stateError).toBe('');
  // The same file given again is offered once.
  session.offerStates(given);
  expect(session.states).toHaveLength(2);
});

it('opens with the study a solver file holds, and counts only changes from it', async () => {
  const session = new CaseSession({ stopRun: async () => {}, confirmClose: () => true });
  const study = { ...defaultStudy(), tmax: 3, events: [{ type: 'fault_on' as const, time: 1, bus: 1, R: 0, X: 0.01 }] };
  await session.open(file(), { study });
  expect(session.study).toEqual(study);
  expect(session.settingsChanged).toBe(false);
  session.study.events![0]!.time = 2;
  expect(session.settingsChanged).toBe(true);
  expect(study.events[0]!.time).toBe(1);
});

it('keeps view mappings separate from case data, downloads and run identity', async () => {
  const original = { network: { marks: [{ id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: { radius: 4 } }] } };
  const session = new CaseSession({ stopRun: async () => {}, confirmClose: () => true });
  await session.open(new File([JSON.stringify({ ...fixture, $ui: { views: original } })], 'mapped.case.json'));
  const before = session.document.export(), document = session.document;
  expect(session.mappings).toEqual(original);
  const changed = structuredClone(original);
  changed.network.marks[0]!.options.radius = 9;
  session.updateMappings(changed);
  changed.network.marks[0]!.options.radius = 20;
  expect(session.mappings).toMatchObject({ network: { marks: [{ options: { radius: 9 } }] } });
  expect(session.document.views).toEqual(original);
  expect(session.document.export()).toEqual(before);
  expect(session.document).toBe(document);
  expect(session.settingsChanged).toBe(true);
  session.updateMappings(original);
  expect(session.settingsChanged).toBe(false);
  await session.open(file());
  expect(session.document).not.toBe(document);
  expect(document.export()).toEqual(before);
  expect(session.mappings).toEqual({});
  session.updateMappings(original);
  await session.close();
  expect(session.mappings).toEqual({});
});

it('declining close preserves the case and run, accepting stops it once', async () => {
  const confirmClose = vi.fn(() => true), stopRun = vi.fn(async () => {});
  const session = new CaseSession({ confirmClose, stopRun });
  await session.open(file());
  session.study.tmax = 20;
  confirmClose.mockReturnValueOnce(false);
  expect(await session.close()).toBe(false);
  expect(stopRun).not.toHaveBeenCalled();
  expect(session.study.tmax).toBe(20);
  expect(await session.close()).toBe(true);
  expect(confirmClose).toHaveBeenCalledTimes(2);
  expect(stopRun).toHaveBeenCalledOnce();
  expect(session.opened).toBe(false);
  expect(session.document.size).toBe(0);
  expect(session.study.tmax).toBe(10);
});
