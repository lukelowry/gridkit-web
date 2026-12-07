import { describe, expect, it } from 'vitest';
import { LibraryError, type Item } from '../library.js';
import { defaultStudy, openSolverFile, parseSolverFile, solverFile, studyDownload } from './index.js';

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
  const study = defaultStudy();
  const items = ['IEEE39.case.json', 'IEEE39.state.json', 'peak.state.json'].map(item);
  const open = (value: unknown) => openSolverFile(new File([JSON.stringify(value)], 'local.solver.json'), items);

  it('uses the uploaded case and state, including a separately named state', async () => {
    const opened = await open({ ...study, system_model_file: './IEEE39.case.json', state_file: 'peak.state.json' });
    expect(opened.entry.path).toBe('IEEE39.case.json');
    expect(opened.state?.path).toBe('peak.state.json');
    expect(opened.study).toEqual(study);
  });
  it('reopens exported settings with either the selected state or a flat start', async () => {
    for (const state of ['IEEE39.state.json', undefined]) {
      const download = studyDownload(study, { case: 'IEEE39.case.json', state });
      const reopened = await openSolverFile(new File([download.write], download.file), items);
      expect(reopened.entry.path).toBe('IEEE39.case.json');
      expect(reopened.state?.path).toBe(state);
      expect(reopened.study).toEqual(study);
    }
  });
  it('reports missing inputs and unsupported file references', async () => {
    await expect(open(study)).rejects.toThrow('names no case');
    await expect(open({ ...study, system_model_file: 'missing.case.json' })).rejects.toBeInstanceOf(LibraryError);
    await expect(open({ ...study, system_model_file: 'IEEE39.case.json', state_file: 'missing.state.json' })).rejects.toThrow('is not a state file');
    await expect(open({ ...study, system_model_file: 'IEEE39.case.json', partition_file: 'p.json' })).rejects.toThrow('partition_file');
  });
});
