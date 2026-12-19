import { testDocument } from './inputs.js';
import { network } from '../src/model/network.js';
import { decode } from '@msgpack/msgpack';
import { compile, parseCase } from './compile.js';
import { readFile } from 'node:fs/promises';
import { caseReader, type Models, type WantedOutput } from 'solver';

const at = new URL('../../../library/cases/', import.meta.url);
export async function libraryCase(name: string) {
  return readFile(new URL(`${name}/${name}.case.json`, at), 'utf8');
}
export async function libraryState(name: string) {
  return JSON.parse(await readFile(new URL(`${name}/states/${name}.state.json`, at), 'utf8')) as { buses: Record<string, { Vr: number; Vi: number }> };
}

export async function libraryPartition(name: string) {
  return readFile(new URL(`${name}/partitions/${name}.partition.json`, at), 'utf8');
}

export function nativeBytes(kind: string, value: unknown, owner?: unknown) {
  const [, data] = decode(compile(kind, value, owner)) as [Uint8Array, Uint8Array<ArrayBuffer>];
  return data;
}

/** Use the original input and ask for every advertised monitor unless the study picks its own. */
export function studyCase(text: string, models: Models, outputs?: readonly WantedOutput[]) {
  const document = testDocument(network, parseCase(text), models), packed = document.layout.bytes;
  const wanted = outputs ?? [...models].flatMap(model => model.monitors.map(({ name }) => ({
    collection: 'devices' as const, class: model.class, output: name,
  })));
  const file = { name: `${crypto.randomUUID()}.case.msgpack`, open: () => new Blob([packed]) };
  return { document, packed, file, ...caseReader.recording(document, wanted) };
}
