import { indexFile, indexedDocument, readPartition, readState, caseReader, type Models, type NetworkModel } from 'solver';
import { caseIndex } from '../src/model/case-file.js';
import { unpack } from '../src/model/messagepack.js';
import type { Case } from '../src/model/case.js';
import { compile, compiledFile } from './compile.js';
import fixture from './small.case.json';

export function emptyCase(): Case {
  return {
    header: { format_version: 0.2, format_revision: 0, case_name: 'Untitled', case_description: '', case_comments: '' },
    params: { freq_base: 60, va_base: 100_000_000 },
    buses: [],
    devices: [],
    signals: [],
  };
}

export function testDocument(network: NetworkModel, source: Case, models?: Models) {
  const file = Uint8Array.from(compile('case', source));
  const [index, data] = unpack<[Uint8Array, Uint8Array<ArrayBuffer>]>(file);
  return indexedDocument({ network, readRow: caseReader.readRow }, caseIndex(unpack(index), data), models);
}

export async function testState(values: unknown, owner: unknown = fixture) {
  const index = await indexFile(compiledFile('test.case.msgpack', owner));
  return (await readState(compiledFile('test.state.msgpack', values, owner), index)).value;
}

export async function testPartition(values: unknown, owner: unknown = fixture) {
  const index = await indexFile(compiledFile('test.case.msgpack', owner));
  return (await readPartition(compiledFile('test.partition.msgpack', values, owner), index)).value;
}
