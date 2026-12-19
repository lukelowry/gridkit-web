import { encode } from '@msgpack/msgpack';
import { expect, it } from 'vitest';
import { caseReader, indexFile, indexedDocument } from 'solver';
import { compiledFile } from '../compile.js';
import fixture from '../small.case.json';

it('opens indexed cases without decoding any elements and reads rows by compiled offsets', async () => {
  const index = await indexFile(compiledFile('example.case.msgpack', fixture));
  let reads = 0;
  const document = indexedDocument({ ...caseReader, readRow(...args) { reads++; return caseReader.readRow(...args); } }, index);
  expect(document.fields({ collection: 'buses' }).find(f => f.id === 'params.kv')?.presence.present).toBe(2);
  expect(reads).toBe(0);
  expect(document.get('b1')?.value.name).toBe('South');
  expect(reads).toBe(1);
  expect([...index.from]).toEqual([0]);
  expect([...index.to]).toEqual([1]);
});

it('rejects JSON, unindexed MessagePack and mismatched input bytes', async () => {
  const file = compiledFile('example.case.msgpack', fixture);
  const bytes = new Uint8Array(await file.arrayBuffer());
  bytes[bytes.length - 1] = bytes.at(-1)! ^ 1;
  for (const input of [JSON.stringify(fixture), encode(fixture), bytes])
    await expect(indexFile(new File([input], file.name))).rejects.toThrow();
});
