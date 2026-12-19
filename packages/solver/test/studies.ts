import { Worker } from 'node:worker_threads';
import type { EngineInput, EngineResult } from './wasm-run.ts';
import { network } from '../src/model/network.js';
import { packCase, parseCase } from '../src/model/case.js';
import { parseState } from '../src/model/state.js';
import { readFile } from 'node:fs/promises';
import { caseReader, CaseDocument, type Models, type WantedOutput } from 'solver';

const at = new URL('../../../library/cases/', import.meta.url);
export async function libraryCase(name: string) {
  return readFile(new URL(`${name}/${name}.case.json`, at), 'utf8');
}
export async function libraryState(name: string) {
  return parseState(await readFile(new URL(`${name}/states/${name}.state.json`, at), 'utf8'));
}

export async function libraryPartition(name: string) {
  return readFile(new URL(`${name}/partitions/${name}.partition.json`, at), 'utf8');
}

/** Use the original input and ask for every advertised monitor unless the study picks its own. */
export function studyCase(text: string, models: Models, outputs?: readonly WantedOutput[]) {
  const value = parseCase(text), document = new CaseDocument(network, value, models);
  const wanted = outputs ?? [...models].flatMap(model => model.monitors.map(({ name }) => ({
    collection: 'devices' as const, class: model.class, output: name,
  })));
  const file = { name: `${crypto.randomUUID()}.case.msgpack`, open: () => new Blob([packCase(value)]) };
  return { document, file, ...caseReader.recording(document, wanted) };
}

export function runWasm(input: EngineInput) {
  return new Promise<EngineResult>((resolve, reject) => {
    const worker = new Worker(new URL('./wasm-run.ts', import.meta.url), { workerData: input });
    let output: EngineResult | undefined;
    worker.once('message', (message: EngineResult) => { output = message; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code === 0 && output) resolve(output);
      else reject(new Error(`GridKit worker exited with code ${code} before completing its run.`));
    });
  });
}

/** Both loads sit at a fixed 1 p.u. Their initial active powers must be -1/R on both engines. */
export const wholeReals = `{
  "header":{"format_version":0.2,"format_revision":0,"case_name":"Whole reals","case_description":"","case_comments":""},
  "params":{"freq_base":60,"va_base":100000000},
  "buses":[
    {"number":0,"class":"Bus","name":"0","params":{"kv":115}},
    {"number":1,"class":"BusInfinite","name":"1","params":{"kv":115}}
  ],
  "devices":[
    {"class":"Branch","id":"line","ports":{"bus1":0,"bus2":1},"params":{"R":0,"X":0.1}},
    {"class":"Genrou","id":"machine","ports":{"bus":0},"params":{}},
    {"class":"LoadZ","id":"signed","ports":{"bus":1},"params":{"R":-1.0,"X":0}},
    {"class":"LoadZ","id":"large","ports":{"bus":1},"params":{"R":4294967297.0,"X":0}}
  ]
}`;
export const initialPower = { LoadZ_signed_p: 1, LoadZ_large_p: -1 / 4294967297 };
