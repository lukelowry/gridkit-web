import { expect, it, vi } from 'vitest';
import { folderOf } from '@gridkit/library';
import { picked } from '@gridkit/library/file';
import { stateFile } from '@gridkit/library/gridkit';
import fixture from '../../../library/test/small.case.json';
import type { MenuCommand, Submenu } from '../ui/menu.js';
import { caseCommands } from './commands.js';
import { CaseSession } from './session.svelte.js';
import type { Workspace } from './workspace.svelte.js';

it('chooses the state runs start from in the case menu: the case\'s states, then a flat start', async () => {
  const library = picked([
    new File([JSON.stringify(fixture)], 'example.case.json'),
    new File(['{"header":{},"buses":{"1":{"Vr":1,"Vi":0},"2":{"Vr":1,"Vi":0}}}'], 'example.state.json'),
    new File(['{"header":{},"buses":{"1":{"Vr":1,"Vi":0}}}'], 'example.peak.state.json'),
  ]);
  const { cases: [entry] } = folderOf('', await library.list(''));
  const session = new CaseSession({ models: () => null, stopRun: async () => {}, confirmClose: () => true });
  await session.open(await library.read(entry!.path), { states: entry!.states.map(item => stateFile(library, item)) });
  const workspace = { caseSession: session } as Workspace;
  const state = () => caseCommands(workspace, []).flat().find(item => 'groups' in item) as Submenu;
  const choices = () => state().groups as MenuCommand[][];
  const checked = () => choices()[0]!.map(item => [item.label, item.checked]);

  expect(state()).toMatchObject({ label: 'State', icon: 'state', detail: 'example' });
  expect(checked()).toEqual([['example', true], ['peak', false], ['Flat start', false]]);
  expect(choices()[1]!.map(item => [item.label, !!item.disabled])).toEqual([['Download state', false]]);

  choices()[0]![2]!.run();
  expect(state().detail).toBe('Flat start');
  expect(checked()).toEqual([['example', false], ['peak', false], ['Flat start', true]]);
  expect(choices()[1]![0]!.disabled).toBe(true);

  // A state that leaves a bus flat warns on its row.
  choices()[0]![1]!.run();
  expect(state().detail).toBe('peak');
  await vi.waitFor(() => expect(state().icon).toBe('warning'));
});
