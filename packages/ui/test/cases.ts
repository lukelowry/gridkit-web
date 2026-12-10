import { folderOf } from '@gridkit/library';
import { picked } from '@gridkit/library/file';
import { stateFile } from '@gridkit/library/gridkit';
import type { Models } from '@gridkit/library/models';
import fixture from '../../library/test/small.case.json';
import { CaseSession } from '../src/app/session.svelte.js';
import { openCase } from '../src/case/open-case.js';
import { serveCase } from '../src/case/serve.js';

/** The small case, with two buses, as `example.case.json`. */
export const smallCase = () => new File([JSON.stringify(fixture)], 'example.case.json');

/** A case worker served in this thread, where Node has no `Worker`: the port `openCase` asks it on. */
export function caseWorker() {
  const { port1, port2 } = new MessageChannel();
  serveCase(port2);
  return port1;
}

/** `value` open as the case file `name`, served in this thread. */
export const openTestCase = (value: unknown, models: Models | null = null, name = 'example.case.json') =>
  openCase(new File([JSON.stringify(value)], name), models, new AbortController().signal, caseWorker());

/** A session without models that closes without asking and has no run to stop; `options` replaces any of these. */
export const caseSession = (options: Partial<ConstructorParameters<typeof CaseSession>[0]> = {}) =>
  new CaseSession({ models: () => null, closeRun: () => {}, read: (file, models, signal) => openCase(file, models, signal, caseWorker()),
    ...options });

/** The small case and the states beside it, as files picked together give them. */
export async function opening(...states: File[]) {
  const library = picked([smallCase(), ...states]), { cases: [entry] } = folderOf('', await library.list(''));
  return { file: await library.read(entry!.path), states: entry!.states.map(item => stateFile(library, item.path)) };
}
