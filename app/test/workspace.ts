import { caseWorker, smallCase } from 'case/test/case.ts';
import type { SolverFile } from 'formats';
import type { Library, LibraryCase } from 'library';
import { testSolver } from 'solver/test/solver.ts';
import { onTestFinished, vi } from 'vitest';
import type { SiteRenderer } from '../src/preferences.js';
import { Workspace, type Host } from '../src/workspace.svelte.js';

/** A page that keeps `kept` in place of the browser's storage and `state` with its tab, matches no media query, and draws each color as it is named. */
export function testHost(kept: Record<string, string> = {}, state: unknown = null) {
  const stored = new Map(Object.entries(kept)), history = { state, replaceState: (state: unknown) => { history.state = structuredClone(state); } };
  return {
    colors: tokens => ({ ...tokens }),
    focus: vi.fn<Host['focus']>(),
    save: vi.fn<Host['save']>(),
    storage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => { stored.set(key, value); } },
    history,
    media: (): ReturnType<Host['media']> => ({ current: false }),
  } satisfies Host;
}

/** A workspace of a solver the test speaks for, disposed with it. */
export function testWorkspace({ library = null, site = {}, host = testHost() }: { library?: Library | null; site?: SiteRenderer; host?: ReturnType<typeof testHost> } = {}) {
  const worker = vi.fn(caseWorker), { solver, run } = testSolver();
  const app = new Workspace({ caseWorker: worker, library: async () => library, solver: async () => solver, renderer: async () => site }, host);
  onTestFinished(() => app.dispose());
  return { app, worker, host, run };
}

/** The small case open in a workspace, beside `files`, with `study` where one is given. */
export async function testSession(files: readonly File[] = [], study?: SolverFile) {
  const parts = testWorkspace(), solver = study && new File([JSON.stringify({ system_model_file: smallCase().name, ...study })], 'example.solver.json');
  if (!await parts.app.openCase({ files: [smallCase(), ...files, ...solver ? [solver] : []] })) throw new Error(parts.app.notices.list.map(({ text }) => text).join('\n'));
  return { ...parts, session: parts.app.session! };
}

/** A library of `cases` as its server would list them. */
export const testLibrary = (...cases: LibraryCase[]): Library => ({ list: async () => ({ cases, favorites: [], collections: [] }) });
