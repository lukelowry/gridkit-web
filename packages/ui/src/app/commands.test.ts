import { expect, it, vi } from 'vitest';
import { caseSession, opening } from '../../test/cases.js';
import type { Command } from '../ui/menu.js';
import { stateCommands } from './commands.js';

it('chooses the state runs start from: the case\'s saved states', async () => {
  const session = caseSession();
  const { file, states } = await opening(
    new File(['{"header":{},"buses":{"1":{"Vr":1,"Vi":0},"2":{"Vr":1,"Vi":0}}}'], 'example.state.json'),
    new File(['{"header":{},"buses":{"1":{"Vr":1,"Vi":0}}}'], 'example.peak.state.json'));
  await session.open(file, { states });
  const choices = () => stateCommands(session).groups as Command[][];
  const checked = () => choices()[0]!.map(item => [item.label, item.checked]);

  expect(stateCommands(session)).toMatchObject({ label: 'State', icon: 'state', detail: 'Default State' });
  expect(stateCommands(session).description).toBeUndefined();
  expect(checked()).toEqual([['Default State', true], ['peak', false]]);
  expect(choices()[1]!.map(item => [item.label, !!item.disabled])).toEqual([['Download state', false]]);

  // A state that leaves a bus flat warns on its row, and says why in its tooltip.
  choices()[0]![1]!.run();
  expect(stateCommands(session).detail).toBe('peak');
  await vi.waitFor(() => expect(stateCommands(session)).toMatchObject({ icon: 'warning', description: '1 bus has no state.' }));
});
