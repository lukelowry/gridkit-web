import { describe, expect, it } from 'vitest';
import { LibraryError, type Item, type Library } from '../library.js';
import { defaultStudy, openSolverFile, parseSolverFile, solverFile, stateFile, studyDownload } from './index.js';

describe('parseSolverFile', () => {
  it('takes the study a solver file holds, and the files it names, by key; output is the solver\'s own', () => {
    const study = { ...defaultStudy(), rel_tol: 1e-7, abs_tol: 1e-9, dt_fixed: 0, max_steps: 0, max_order: 5, consistent_ic_type: 'ya_ydp' as const };
    const parsed = parseSolverFile(JSON.stringify({ system_model_file: 'IEEE39.case.json', state_file: 'IEEE39.state.json',
      partition_file: 'IEEE39.partition.json', output_file: 'result.csv', output_format: 'binary', ...study }));
    expect(parsed.study).toEqual(study);
    expect(parsed.files).toEqual({ system_model_file: 'IEEE39.case.json', state_file: 'IEEE39.state.json', partition_file: 'IEEE39.partition.json' });
    expect(parseSolverFile(JSON.stringify(defaultStudy())).study).not.toHaveProperty('rel_tol');
    // GridKit's own word for no step limit.
    expect(parseSolverFile(JSON.stringify({ ...defaultStudy(), max_steps: -1 })).study.max_steps).toBe(-1);
  });
  it('refuses a setting the study does not hold, and what is no solver file', () => {
    expect(() => parseSolverFile(JSON.stringify({ ...defaultStudy(), error_tolerance: 1e-4 }))).toThrow('error_tolerance');
    expect(() => parseSolverFile(JSON.stringify({ ...defaultStudy(), state_file: 7 }))).toThrow('state_file');
    expect(() => parseSolverFile('[]')).toThrow('Expected a solver file object.');
    expect(() => parseSolverFile(JSON.stringify({ ...defaultStudy(), tmax: 0 }))).toThrow('tmax');
  });
});

describe('solverFile', () => {
  it('makes a study the solver file of a run: its files by name, fixed as it is asked for', () => {
    const study = defaultStudy(), solver = solverFile(study, { case: 'a.case.json' });
    study.tmax = 99;
    expect(solver).toMatchObject({ tmax: 10, events: [], system_model_file: 'a.case.json' });
    expect(solver).not.toHaveProperty('state_file');
    expect(solverFile(study, { case: 'a.case.json', state: 'a.state.json' })).toMatchObject({ system_model_file: 'a.case.json', state_file: 'a.state.json' });
  });
  it('lets IDA take as many steps as it needs unless the study sets a limit', () => {
    const files = { case: 'a.case.json' };
    expect(solverFile(defaultStudy(), files)).toMatchObject({ max_steps: -1, rel_tol: 1e-5, abs_tol: 1e-5 });
    expect(solverFile({ ...defaultStudy(), max_steps: 5, rel_tol: 1e-3 }, files)).toMatchObject({ max_steps: 5, rel_tol: 1e-3 });
    expect(solverFile({ ...defaultStudy(), rel_tol: undefined, abs_tol: undefined, max_steps: undefined }, files))
      .toMatchObject({ max_steps: -1, rel_tol: 1e-5, abs_tol: 1e-5 });
    expect(solverFile({ ...defaultStudy(), max_steps: 0 }, files).max_steps).toBe(0);
  });
});

describe('openSolverFile', () => {
  const item = (name: string): Item => ({ name, folder: false, size: name.length, modified: null });
  /** A library of folders of files, each file holding `contents[path]` or `{}`. */
  function library(folders: Record<string, readonly string[]>, contents: Record<string, unknown> = {}): Library & { listed: string[] } {
    const listed: string[] = [];
    return {
      listed,
      async list(path) {
        listed.push(path);
        const names = folders[path];
        if (!names) throw new LibraryError('missing', 'The library has no such folder.');
        return names.map(item);
      },
      async read(path) { return new File([JSON.stringify(contents[path] ?? {})], path); },
    };
  }
  const study = { tmax: 10, dt_monitor: 0.01, events: [{ type: 'fault_on' as const, time: 1, bus: 16, R: 0, X: 0.01 }] };

  it('opens the case and state a solver file names, found beside it, with its study', async () => {
    const source = library({ 'IEEE/IEEE39/': ['IEEE39.case.json', 'IEEE39.state.json', 'IEEE39.peak.state.json', 'IEEE39.fault.solver.json'] },
      { 'IEEE/IEEE39/IEEE39.fault.solver.json': { system_model_file: 'IEEE39.case.json', state_file: 'IEEE39.peak.state.json', ...study } });
    const opened = await openSolverFile(source, { path: 'IEEE/IEEE39/IEEE39.fault.solver.json', stem: 'IEEE39.fault', size: 1, modified: null });
    expect(opened.case).toMatchObject({ path: 'IEEE/IEEE39/IEEE39.case.json', stem: 'IEEE39', folder: 'IEEE/' });
    expect(opened.case.states.map(state => state.stem)).toEqual(['IEEE39', 'IEEE39.peak']);
    expect(opened.state).toEqual({ path: 'IEEE/IEEE39/IEEE39.peak.state.json', stem: 'IEEE39.peak', size: 22, modified: null });
    expect(opened.study).toEqual(study);
    expect(source.listed).toEqual(['IEEE/IEEE39/']);
  });
  it('finds a state in another folder, and starts from none where the solver file names none', async () => {
    const source = library({ 'IEEE/': ['IEEE39.case.json'], 'states/': ['IEEE39.summer.state.json'] }, {
      'IEEE/a.solver.json': { system_model_file: 'IEEE39.case.json', state_file: '../states/IEEE39.summer.state.json', ...study },
      'IEEE/b.solver.json': { system_model_file: 'IEEE39.case.json', ...study } });
    const file = (stem: string) => ({ path: `IEEE/${stem}.solver.json`, stem, size: 1, modified: null });
    expect((await openSolverFile(source, file('a'))).state?.path).toBe('states/IEEE39.summer.state.json');
    expect((await openSolverFile(source, file('b'))).state).toBeNull();
  });
  it('reopens exported settings beside the case, with a relative state reference or a flat start', async () => {
    const folders = { 'IEEE/': ['model.case.json', 'model.solver.json'], 'shared/': ['peak.state.json'] };
    const source = library(folders, {}), entry = { path: 'shared/peak.state.json', stem: 'peak', size: 2, modified: null };
    const state = stateFile(source, entry, 'IEEE/model.case.json');
    for (const reference of [state.reference, undefined]) {
      const download = studyDownload(study, { case: 'model.case.json', state: reference });
      const path = 'IEEE/' + download.file;
      const reopened = await openSolverFile(library(folders, { [path]: JSON.parse(download.text) }),
        { path, stem: 'model', size: download.text.length, modified: null });
      expect(reopened.case.path).toBe('IEEE/model.case.json');
      expect(reopened.state?.path).toBe(reference ? entry.path : undefined);
      expect(reopened.study).toEqual(study);
    }
  });
  it('says what a solver file names that is not there, and refuses files the UI does not run', async () => {
    const source = library({ '': ['IEEE39.case.json', 'IEEE39.state.json'] }, {
      'none.solver.json': study, 'missing.solver.json': { system_model_file: 'IEEE14.case.json', ...study },
      'stateless.solver.json': { system_model_file: 'IEEE39.case.json', state_file: 'IEEE39.json', ...study },
      'partitioned.solver.json': { system_model_file: 'IEEE39.case.json', partition_file: 'IEEE39.partition.json', ...study } });
    const open = (stem: string) => openSolverFile(source, { path: `${stem}.solver.json`, stem, size: 1, modified: null });
    await expect(open('none')).rejects.toThrow('none names no case.');
    await expect(open('missing')).rejects.toEqual(new LibraryError('missing', 'missing names IEEE14.case.json, which is not a case beside it.'));
    await expect(open('stateless')).rejects.toEqual(new LibraryError('missing', 'stateless names IEEE39.json, which is not a state beside it.'));
    await expect(open('partitioned')).rejects.toThrow('partitioned names files the UI does not run: partition_file.');
  });
});
