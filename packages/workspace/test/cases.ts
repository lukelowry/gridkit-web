import type { CompiledFile } from 'formats';
import type { Solver } from 'solver';
import { onTestFinished } from 'vitest';
import { testModels } from '../../formats/test/models.js';
import { testSolver } from '../../solver/test/solver.js';
import { compiledFile } from '../../formats/test/compile.js';
import { studyInput } from '../src/study/inputs.js';
import { selectedCases, selectedFiles } from 'library';
import fixture from '../../formats/test/small.case.json';
import { CaseSession, type Opening, type SessionOptions } from '../src/case/session.svelte.js';
import { openCase } from '../src/case/open.svelte.js';
import { serveCase } from '../src/case/worker.js';
import { Connection } from '../src/connection.svelte.js';
import { Notices } from '../src/notices.svelte.js';
import { createPreferences } from '../src/preferences/state.svelte.js';
import { testHost } from './host.js';

/** The small case, with two buses, as `example.case.msgpack`. */
export const smallCase = () => compiledFile('example.case.msgpack', fixture);

/** A case worker served in this thread, where Node has no `Worker`: the port `openCase` asks it on. */
export function caseWorker() {
  const { port1, port2 } = new MessageChannel();
  serveCase(port2);
  return port1;
}

/** `value` open as the case file `name`, served in this thread. */
export const openTestCase = (value: unknown, name = 'example.case.msgpack') =>
  openCase(compiledFile(name, value), new AbortController().signal, caseWorker(), testModels);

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
export async function caseSession(file: CompiledFile, { solvers, notices, ...opening }: Opening & Partial<Pick<SessionOptions, 'solvers' | 'notices'>> = {}) {
  const session = await CaseSession.create(file, {
    solvers: solvers ?? { all: [], added: [], adding: false },
    preferences: createPreferences(testHost(), '{}'), notices: notices ?? new Notices(),
    colors: tokens => Object.fromEntries(Object.keys(tokens).map(role => [role, '#808080'])) as never,
    download: async () => {}, caseWorker, resultsWorker: () => { throw new Error('Unexpected results worker'); },
  }, opening);
  onTestFinished(() => session.destroy());
  return session;
}

/** The small case and the states beside it, as files picked together give them. */
export async function opening(...states: File[]) {
  const files = [smallCase(), ...states], library = selectedFiles(files), [entry] = selectedCases(files);
  return { file: await library.read(entry!.path), states: entry!.states.map(item => studyInput('state', library, item.path)) };
}

export const parseCase = (text: string): import('formats').Case => JSON.parse(text);
