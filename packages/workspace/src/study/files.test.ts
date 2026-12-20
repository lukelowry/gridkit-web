import { studyFormat, parseSolverFile, type NamedFile } from 'formats';
import { expect, it } from 'vitest';
import { openSolverFile, readSolverFile, studyDownload } from './files.js';


const model = 'IEEE39.case.msgpack';
const study = {
  system_model_file: `./${model}`, state_file: 'peak.state.msgpack', partition_file: 'p.partition.msgpack',
  output_file: 'my-output.csv', output_format: 'csv', max_steps: 0,
  future: { options: [null, false, -1] }, events: [{ type: 'future', payload: [1, 2] }],
};
const items = [model, 'peak.state.msgpack', 'p.partition.msgpack'].map(name => new File(['{}'], name));
const open = (value: unknown) => openSolverFile(new File([JSON.stringify(value)], 'study.solver.json'), items);

it('reads and downloads the whole solver file including omissions and unfamiliar options', async () => {
  const opened = await open(study);
  expect(opened.entry.path).toBe(model);
  await expect(open({ ...study, state_file: ' ' })).rejects.toThrow('state_file');
  await expect(open({ ...study, partition_file: 'missing.partition.msgpack' })).rejects.toThrow('missing.partition.msgpack');
  await expect(open({ ...study, partition_file: 'peak.state.msgpack' })).rejects.toThrow('partition_file');
  expect(opened.study).toEqual(study);
  const saved = studyDownload(opened.study, model);
  expect(saved.file).toBe('IEEE39.solver.json');
  expect(parseSolverFile(await saved.blob.text())).toEqual(study);
  expect(parseSolverFile('{}')).toEqual({});
});

it('only requires an object at the JSON boundary and resolves named inputs when opening a case', async () => {
  for (const text of ['null', '[]', '1', 'false']) expect(() => parseSolverFile(text)).toThrow('Expected a solver file object');
  expect(() => parseSolverFile('{')).toThrow(SyntaxError);
  // A solver file that names no case opens the only one selected with it.
  expect((await open({})).entry.path).toBe(model);
  await expect(openSolverFile(new File(['{}'], 'study.solver.json'), [...items, new File(['{}'], 'other.case.msgpack')])).rejects.toThrow('study.solver.json names no case.');
  await expect(readSolverFile(new File(['{'], 'broken.solver.json'))).rejects.toThrow('broken.solver.json is not valid JSON.');
  await expect(readSolverFile(new File(['[]'], 'list.solver.json'))).rejects.toThrow('Expected a solver file object');
  await expect(readSolverFile(new File([new Uint8Array((1 << 20) + 1)], 'big.solver.json'))).rejects.toThrow('smaller than 1 MiB');
  await expect(open({ ...study, system_model_file: 'missing.case.msgpack' })).rejects.toThrow('missing.case.msgpack');
  await expect(open({ ...study, state_file: 'missing.state.msgpack' })).rejects.toThrow('missing.state.msgpack');
});

it('writes explicit run settings when creating a new study', () => {
  expect(studyFormat.create({ case: model, state: 'peak.state.msgpack' })).toEqual({ system_model_file: model, state_file: 'peak.state.msgpack',
    output_file: 'IEEE39.results.csv', output_format: 'csv', tmax: 10, dt_monitor: 0.01, events: [],
    rel_tol: 1e-3, abs_tol: 1e-5, dt_fixed: 0, max_steps: -1, max_order: 5, consistent_ic_type: 'ya_ydp' });
});

it('gives a solver each file its solver file names, by the name of the file given for it, and leaves the output its own', async () => {
  const asked: [string, string][] = [];
  const read = async (key: string, reference: string): Promise<NamedFile> => {
    asked.push([key, reference]);
    return { name: `x.${key}.msgpack`, open: () => new Blob([reference]) };
  };
  const { settings, files } = await studyFormat.prepare(study, read);
  expect(asked).toEqual([['case', `./${model}`], ['state', 'peak.state.msgpack'], ['partition', 'p.partition.msgpack']]);
  expect(settings).toEqual({ ...study, system_model_file: 'x.case.msgpack', state_file: 'x.state.msgpack',
    partition_file: 'x.partition.msgpack' });
  expect(files.map(file => file.name)).toEqual(['x.case.msgpack', 'x.state.msgpack', 'x.partition.msgpack']);
  expect(study.system_model_file).toBe(`./${model}`);
  for (const reference of ['', 3, null]) await expect(studyFormat.prepare({ ...study, partition_file: reference }, read))
    .rejects.toThrow('partition_file must name an input file.');
});
