import { defaultStudy, parseSolverFile } from 'formats';
import { expect, it } from 'vitest';
import { openSolverFile, readSolverFile } from './files.js';

const model = 'IEEE39.case.msgpack';
const study = {
  system_model_file: `./${model}`, state_file: 'peak.state.msgpack', partition_file: 'p.partition.msgpack',
  output_file: 'my-output.csv', output_format: 'csv', reference_file: 'reference.csv', max_steps: 0,
  future: { options: [null, false, -1] }, events: [{ type: 'future', payload: [1, 2] }],
};
const items = [model, 'peak.state.msgpack', 'p.partition.msgpack', 'IEEE39.state.msgpack'].map(name => new File(['{}'], name));
const open = (value: unknown, files = items) => openSolverFile(new File([JSON.stringify(value)], 'study.solver.json'), files);

it('opens the whole solver file with the case and inputs it names, though an input is not named for the case', async () => {
  const opened = await open(study);
  expect(opened.study).toEqual(study);
  expect(opened.entry.name).toBe(model);
  expect(opened.entry.is(study.system_model_file)).toBe(true);
  expect(opened.entry.inputs.state.map(file => file.name)).toEqual(['IEEE39.state.msgpack', 'peak.state.msgpack']);
  expect(opened.entry.inputs.partition.map(file => file.name)).toEqual(['p.partition.msgpack']);
  await expect(open({ ...study, state_file: ' ' })).rejects.toThrow('state_file');
  await expect(open({ ...study, partition_file: 'peak.state.msgpack' })).rejects.toThrow('partition_file');
  for (const [key, name] of [['system_model_file', 'missing.case.msgpack'], ['state_file', 'missing.state.msgpack'], ['partition_file', 'missing.partition.msgpack']] as const)
    await expect(open({ ...study, [key]: name })).rejects.toThrow(`${name} was not opened with study.solver.json.`);
});

it('opens the only case picked with a solver file that names none', async () => {
  expect((await open({})).entry.name).toBe(model);
  await expect(open({}, [...items, new File(['{}'], 'other.case.msgpack')])).rejects.toThrow('study.solver.json names no case.');
});

it('says why a file holds no solver file', async () => {
  for (const text of ['null', '[]', '1', 'false']) await expect(readSolverFile(new File([text], 'list.solver.json'))).rejects.toThrow('Expected a solver file object');
  await expect(readSolverFile(new File(['{'], 'broken.solver.json'))).rejects.toThrow('broken.solver.json is not valid JSON.');
  await expect(readSolverFile(new File([new Uint8Array((1 << 20) + 1)], 'big.solver.json'))).rejects.toThrow('smaller than 1 MiB');
  expect(parseSolverFile('{}')).toEqual({});
});

it('writes explicit run settings for a new study', () => {
  expect(defaultStudy({ case: model, state: 'peak.state.msgpack' })).toEqual({ system_model_file: model, state_file: 'peak.state.msgpack',
    output_file: 'IEEE39.results.csv', output_format: 'csv', tmax: 10, dt_monitor: 0.01, events: [],
    rel_tol: 1e-3, abs_tol: 1e-5, dt_fixed: 0, max_steps: -1, max_order: 5 });
});
