import { onTestFinished } from 'vitest';
import { testModels, testSolver } from '../../solver/test/models.js';
import { caseReader, type Solver } from 'solver';
import { studyInput } from '../src/study/inputs.js';
import { selectedCases, selectedFiles } from 'library';
import fixture from '../../solver/test/small.case.json';
import { CaseSession, type Opening, type SessionOptions } from '../src/case/session.svelte.js';
import { openCase } from '../src/case/open.svelte.js';
import { serveCase } from '../src/case/worker.js';
import { Connection } from '../src/connection.svelte.js';
import { Notices } from '../src/notices.svelte.js';
import { createPreferences } from '../src/preferences/state.svelte.js';

/** The small case, with two buses, as `example.case.json`. */
export const smallCase = () => new File([JSON.stringify(fixture)], 'example.case.json');

/** A case worker served in this thread, where Node has no `Worker`: the port `openCase` asks it on. */
export function caseWorker() {
  const { port1, port2 } = new MessageChannel();
  serveCase(port2);
  return port1;
}

/** `value` open as the case file `name`, served in this thread. */
export const openTestCase = (value: unknown, name = 'example.case.json') =>
  openCase(new File([JSON.stringify(value)], name), new AbortController().signal, caseWorker(), testModels);

export const testChoice = { name: 'Test', address: '/test/', open: async () => { throw new Error('Unexpected solver connection'); } };

export function connectedSolver(...others: string[]) {
  const choices = [testChoice, ...others.map(name => ({ ...testChoice, name, address: '/' + name + '/' }))];
  const all = choices.map(choice => {
    const connection = new Connection<Solver>(choice.open);
    connection.value = { ...testSolver, start() { throw new Error('Unexpected run'); }, close() {} };
    return { choice, connection };
  });
  return { all, added: [] as typeof all, adding: false };
}

/** A fresh session served in this thread, closed with the test. */
export async function caseSession(file: File, { solvers, notices, ...opening }: Opening & Partial<Pick<SessionOptions, 'solvers' | 'notices'>> = {}) {
  const session = await CaseSession.create(file, {
    solvers: solvers ?? { all: [], added: [], adding: false },
    preferences: createPreferences('{}'), notices: notices ?? new Notices(),
    colors: tokens => Object.fromEntries(Object.keys(tokens).map(role => [role, '#808080'])) as never,
    download: async () => {}, caseWorker,
  }, opening);
  onTestFinished(() => session.destroy());
  return session;
}

/** The small case and the states beside it, as files picked together give them. */
export async function opening(...states: File[]) {
  const files = [smallCase(), ...states], library = selectedFiles(files), [entry] = selectedCases(files);
  return { file: await library.read(entry!.path), states: entry!.states.map(item => studyInput('state', library, item.path)) };
}

/** Decode a fixture with the integration tests' formats. */
export const parseCase = (text: string) => caseReader.readCase(new TextEncoder().encode(text)).value;
