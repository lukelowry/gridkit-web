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
  const packed = packCase(value);
  const file = { name: `${crypto.randomUUID()}.case.msgpack`, open: () => new Blob([packed]) };
  return { document, packed, file, ...caseReader.recording(document, wanted) };
}
