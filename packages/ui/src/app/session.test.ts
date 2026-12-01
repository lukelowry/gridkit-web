import { expect, it, vi } from 'vitest';
import { CaseSession } from './session.svelte.js';
import { serializeCase } from '@gridkit/library';
import fixture from '../../../library/test/small.case.json';

const file = () => new File([JSON.stringify(fixture)], 'example.case.json');

it('preserves native export formatting after a file opens', async () => {
  const session = new CaseSession({ stopRun: async () => {}, confirmReplace: () => true });
  await session.open(new File([JSON.stringify({ ...fixture, devices: [
    { class: 'LoadZ', id: 'load', ports: { bus: 1 }, params: { R: 1, X: 0 } },
  ] })], 'example.case.json'));
  expect(serializeCase(session.document.export())).toContain('"R": 1.0');
});

it('keeps the previous case and study when a replacement is invalid or cancellation fails', async () => {
  const stopRun = vi.fn(async () => {}), confirmReplace = vi.fn(() => true);
  const session = new CaseSession({ stopRun, confirmReplace });
  await session.open(file());
  session.updateStudy({ ...session.study, tmax: 15 });
  const current = session.document, study = session.study;
  await expect(session.open(new File(['{'], 'invalid.json'))).rejects.toThrow();
  expect(confirmReplace).not.toHaveBeenCalled();
  expect(stopRun).not.toHaveBeenCalled();
  stopRun.mockRejectedValueOnce(new Error('Cancellation failed'));
  await expect(session.open(file())).rejects.toThrow('Cancellation failed');
  expect(session.document).toBe(current);
  expect(session.study).toBe(study);
  expect(session.busy).toBe(false);
});

it('keeps current solver values separate from the opened case', async () => {
  const session = new CaseSession({ stopRun: async () => {}, confirmReplace: () => true });
  await session.open(file());
  expect(session.settingsChanged).toBe(false);
  session.updateStudy({ ...session.study, tmax: 15 });
  expect(session.settingsChanged).toBe(true);
  expect(session.document.info.header.case_name).toBe(fixture.header.case_name);
  expect(session.study.tmax).toBe(15);
  session.study.tmax = 10;
  expect(session.settingsChanged).toBe(false);
});

it('keeps the active case on declined replacement and clears all state on close', async () => {
  const confirmReplace = vi.fn(() => true), session = new CaseSession({ stopRun: async () => {}, confirmReplace });
  await session.open(file());
  session.updateStudy({ ...session.study, tmax: 15 });
  const current = session.document;
  confirmReplace.mockReturnValueOnce(false);
  expect(await session.open(file())).toBe(false);
  expect(session.document).toBe(current);
  expect(session.study.tmax).toBe(15);
  expect(await session.close()).toBe(true);
  expect(session.opened).toBe(false);
  expect(session.document.size).toBe(0);
});

it('starts runs from a state file as it was given, named for this use of it, until the case is replaced or closed', async () => {
  const session = new CaseSession({ stopRun: async () => {}, confirmReplace: () => true });
  await session.open(file());
  expect(session.state).toBeNull();
  const given = new Blob(['{"buses":{},"devices":{}}']);
  session.useState(given);
  expect(session.settingsChanged).toBe(true);
  const first = session.state!;
  expect(first.name).toMatch(/^[0-9a-f-]{36}\.state\.json$/);
  expect(first.open()).toBe(given);
  // Chosen again, it is named again: a solver is never told two contents are one file.
  session.useState(given);
  expect(session.state!.name).not.toBe(first.name);
  session.useState(null);
  expect(session.state).toBeNull();
  expect(session.settingsChanged).toBe(false);
  session.useState(given);
  await session.open(file());
  expect(session.state).toBeNull();
  session.useState(given);
  await session.close();
  expect(session.state).toBeNull();
});

it('keeps view mappings separate from case data, downloads and run identity', async () => {
  const original = { network: { marks: [{ id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: { radius: 4 } }] } };
  const session = new CaseSession({ stopRun: async () => {}, confirmReplace: () => true });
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
  const confirmReplace = vi.fn(() => true), stopRun = vi.fn(async () => {});
  const session = new CaseSession({ confirmReplace, stopRun });
  await session.open(file());
  session.study.tmax = 20;
  confirmReplace.mockReturnValueOnce(false);
  expect(await session.close()).toBe(false);
  expect(stopRun).not.toHaveBeenCalled();
  expect(session.study.tmax).toBe(20);
  expect(await session.close()).toBe(true);
  expect(confirmReplace).toHaveBeenLastCalledWith(undefined);
  expect(stopRun).toHaveBeenCalledOnce();
  expect(session.opened).toBe(false);
  expect(session.study.tmax).toBe(10);
});
