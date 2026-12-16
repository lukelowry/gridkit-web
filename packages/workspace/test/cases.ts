import { formats } from 'gridkit-adapter';
import { studyInput } from '../src/study/inputs.js';
import { pickedCases, pickedFiles, type Library } from 'library';
import type { Models, Solver } from 'solver';
import fixture from '../../solver/test/small.case.json';
import { CaseSession, type SessionOptions } from '../src/case/session.svelte.js';
import { openCase } from '../src/case/open.js';
import { serveCase } from '../src/case/worker.js';
import { Connection } from '../src/connection.svelte.js';
import { Notices } from '../src/notices.svelte.js';
import { createPreferences } from '../src/preferences/state.svelte.js';

/** The small case, with two buses, as `example.case.json`. */
export const smallCase = () => new File([JSON.stringify(fixture)], 'example.case.json');

/** A case worker served in this thread, where Node has no `Worker`: the port `openCase` asks it on. */
export function caseWorker() {
  const { port1, port2 } = new MessageChannel();
  serveCase(port2, formats);
  return port1;
}

/** `value` open as the case file `name`, served in this thread. */
export const openTestCase = (value: unknown, models: Models | null = null, name = 'example.case.json') =>
  openCase(new File([JSON.stringify(value)], name), models, new AbortController().signal, caseWorker(), formats);

/** A solver that answers with `models` alone, connected. */
export function solverWith(models: Models) {
  const solver = new Connection<Solver>(async () => null);
  solver.value = { models } as Solver;
  return solver;
}

/** A session with no solver, opening its cases in this thread; `options` replaces any of what it works with. */
export const caseSession = (options: Partial<SessionOptions> = {}) => new CaseSession({
  solver: new Connection<Solver>(async () => null), library: new Connection<Library>(async () => null), preferences: createPreferences('{}'), notices: new Notices(),
  colors: tokens => Object.fromEntries(Object.keys(tokens).map(role => [role, '#808080'])) as never,
  download: async () => {}, formats, caseWorker, ...options,
});

/** The small case and the states beside it, as files picked together give them. */
export async function opening(...states: File[]) {
  const library = pickedFiles([smallCase(), ...states]), [entry] = pickedCases(library.inventory.files);
  return { file: await library.read(entry!.path), states: entry!.states.map(item => studyInput('state', library, item.path)) };
}

/** Decode a fixture with the integration tests' formats. */
export const parseCase = (text: string) => formats.reader.readCase(text).value;
