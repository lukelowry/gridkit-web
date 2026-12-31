import { Decoder, Encoder } from '@msgpack/msgpack';
import { hash } from 'node:crypto';
import { expect, it } from 'vitest';
import { pack, Reader, readInput, unpack } from './messagepack.js';

const long = 'x'.repeat(300), values = [0, 127, 128, 255, 256, 65535, 65536, 2 ** 32 - 1, 2 ** 32, 2 ** 53 - 1, -1, -32, -33, -128, -129, -32768, -32769,
  -(2 ** 31), -(2 ** 31) - 1, 0.1, -1.5e300, '', 'bus1', 'North \u26a1', 'x'.repeat(31), 'x'.repeat(32), long, long.repeat(300), true, false, null,
  [], {}, Array.from({ length: 20 }, (_, i) => i), Array.from({ length: 70_000 }, () => 1), Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['k' + i, [i]]))];

it('reads and steps over every value a JSON document can hold', () => {
  const bytes = pack(JSON.stringify(values)), reader = new Reader(bytes);
  expect(unpack(bytes)).toEqual(values);
  expect(reader.list()).toBe(values.length);
  for (const value of values) {
    const at = reader.at, kind = { number: 'number', string: 'text', boolean: 'bool' }[typeof value as string] ?? null;
    expect(reader.kind()).toBe(kind);
    expect(reader.value()).toEqual(value);
    const next = reader.at;
    const again = (read: () => unknown) => { reader.at = at; const found = read(); expect(reader.at).toBe(next); return found; };
    expect(again(() => reader.number())).toBe(typeof value === 'number' ? value : NaN);
    if (typeof value === 'string') for (const read of [() => reader.text(), () => reader.key(), () => reader.key()]) expect(again(read)).toBe(value);
    else expect(() => { reader.at = at; reader.text(); }).toThrow('Expected text');
    reader.at = next;
  }
  expect(() => reader.end()).not.toThrow();
});

it('reads numbers as any other encoder writes them', () => {
  const bytes = Uint8Array.from([0xca, ...new Uint8Array(new Float32Array([1.5]).buffer).reverse(), 0xd3, ...Array<number>(8).fill(0xff)]);
  const reader = new Reader(bytes);
  expect([reader.number(), reader.number()]).toEqual([1.5, -1]);
  const large = new Reader(new Encoder({ useBigInt64: true }).encode(2n ** 40n));
  expect(large.number()).toBe(2 ** 40);
});

it('refuses a document cut anywhere, or with more after it', () => {
  const bytes = pack(JSON.stringify({ name: 'North', values: [1, 300, 0.5, { deep: long }], last: 'end' }));
  const read = (part: Uint8Array<ArrayBuffer>) => { const reader = new Reader(part); reader.skip(); reader.end(); };
  read(bytes);
  for (let end = 0; end < bytes.length; end++) expect(() => read(bytes.slice(0, end)), String(end)).toThrow('The file is incomplete.');
  expect(() => read(Uint8Array.of(...bytes, 0))).toThrow('Expected the end of the file');
});

it('gives a solver the same MessagePack, whichever way a file was written', async () => {
  const text = '\uFEFF{ "b": 1.0, "a": [1e2, "\\u00e9"] }', read = (bytes: Uint8Array) => new Decoder().decode(bytes);
  const json = await readInput(new File([text], 'a.case.json'), read);
  const native = new File([json.data], 'a.case.msgpack');
  const packed = await readInput(native, read);
  expect(json.value).toEqual({ b: 1, a: [100, '\u00e9'] });
  expect(packed).toEqual({ digest: json.digest, value: json.value, data: native });
  expect(packed.data).toBe(native);
  expect(json.digest).toBe(hash('sha256', new Uint8Array(await json.data.arrayBuffer())));
});

it('names the file it could not read', async () => {
  await expect(readInput(new File(['{'], 'bad.case.json'), unpack)).rejects.toThrow('bad.case.json is not valid JSON.');
  await expect(readInput(new File(['{}'], 'bad.state.msgpack'), bytes => new Reader(bytes).map())).rejects.toThrow('bad.state.msgpack: Expected an object');
  const large = Object.defineProperty(new File([], 'large.case.json'), 'size', { value: 2 ** 29 });
  await expect(readInput(large, unpack)).rejects.toThrow('large.case.json: JSON files must be smaller than 512 MB');
});
