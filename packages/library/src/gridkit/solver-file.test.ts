import { expect, it } from 'vitest';
import { defaultStudy, openSolverFile, parseSolverFile, studyDownload } from './index.js';

const model = 'IEEE39.case.json';
const study = {
  system_model_file: `./${model}`, state_file: 'peak.state.json', partition_file: 'p.json',
  output_file: 'my-output.csv', output_format: 'csv', max_steps: 0,
  future: { options: [null, false, -1] }, events: [{ type: 'future', payload: [1, 2] }],
};
const items = [model, 'peak.state.json', 'p.json'].map(name => ({ name, folder: false, size: 1 }));
const open = (value: unknown) => openSolverFile(new File([JSON.stringify(value)], 'study.solver.json'), items);

it('reads and downloads the whole solver file including omissions and unfamiliar options', async () => {
  const opened = await open(study);
  expect(opened.entry.path).toBe(model);
  expect(opened.state).toBe('peak.state.json');
  expect(opened.study).toEqual(study);
  const saved = studyDownload(opened.study, model);
  expect(saved.file).toBe('IEEE39.solver.json');
  expect(parseSolverFile(saved.write)).toEqual(study);
  expect(parseSolverFile('{}')).toEqual({});
});

it('only requires an object at the JSON boundary and resolves named inputs when opening a case', async () => {
  for (const text of ['null', '[]', '1', 'false']) expect(() => parseSolverFile(text)).toThrow('Expected a solver file object');
  expect(() => parseSolverFile('{')).toThrow(SyntaxError);
  await expect(open({})).rejects.toThrow('names no case');
  await expect(open({ ...study, system_model_file: 'missing.case.json' })).rejects.toThrow('missing.case.json');
  await expect(open({ ...study, state_file: 'missing.state.json' })).rejects.toThrow('missing.state.json');
});

it('writes explicit run settings when creating a new study', () => {
  expect(defaultStudy(model, 'peak.state.json')).toEqual({ system_model_file: model, state_file: 'peak.state.json',
    output_file: 'IEEE39.results.csv', output_format: 'csv', tmax: 10, dt_monitor: 0.01, events: [],
    rel_tol: 1e-3, abs_tol: 1e-5, dt_fixed: 0, max_steps: -1, max_order: 5, consistent_ic_type: 'ya_ydp' });
});
