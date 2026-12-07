import { folderOf } from '@gridkit/library';
import { picked } from '@gridkit/library/file';
import { stateFile } from '@gridkit/library/gridkit';
import fixture from '../../library/test/small.case.json';
import { CaseSession } from '../src/app/session.svelte.js';

/** The small case, with two buses, as `example.case.json`. */
export const smallCase = () => new File([JSON.stringify(fixture)], 'example.case.json');

/** A session without models that closes without asking and has no run to stop; `options` replaces any of these. */
export const caseSession = (options: Partial<ConstructorParameters<typeof CaseSession>[0]> = {}) =>
  new CaseSession({ models: () => null, stopRun: async () => {}, confirmClose: () => true, ...options });

/** The small case and the states beside it, as files picked together give them. */
export async function opening(...states: File[]) {
  const library = picked([smallCase(), ...states]), { cases: [entry] } = folderOf('', await library.list(''));
  return { file: await library.read(entry!.path), states: entry!.states.map(item => stateFile(library, item)) };
}
