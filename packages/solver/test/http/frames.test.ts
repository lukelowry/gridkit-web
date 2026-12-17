import { expect, it } from 'vitest';
import contract from '../contract.json' with { type: 'json' };
import { Interrupted, Pages, pageBytes, maxHeaderBytes, maxRowBytes } from '../../src/http/frames.js';
import { Recording } from '../../src/storage/recording.js';
import { memoryRows } from '../../src/storage/memory.js';

it('bounds pages and wide rows the same way as the Go writer', () => {
  expect(contract).toMatchObject({ pageBytes, maxHeaderBytes, maxRowBytes });
});

function answer(bytes: Uint8Array, fragment = bytes.length) {
  let offset = 0;
  return new Response(new ReadableStream<Uint8Array>({ pull(controller) {
    if (offset === bytes.length) { controller.close(); return; }
    controller.enqueue(bytes.slice(offset, offset + fragment));
    offset = Math.min(bytes.length, offset + fragment);
  } }));
}

function reply(header: unknown, values = new Float64Array()) {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const bytes = new Uint8Array(4 + json.length + values.byteLength);
  new DataView(bytes.buffer).setUint32(0, json.length, true);
  bytes.set(json, 4);
  bytes.set(new Uint8Array(values.buffer), 4 + json.length);
  return bytes;
}

const completed = { first: 0, count: 2, rows: 2, state: 'completed', range: [0, .5], columns: ['v', 'a'] };
const data = Float64Array.of(0, 1, 2, .5, 3, 4);
const recording = () => new Recording(memoryRows({ used: 0 }));

it('commits complete rows across fragmented pages with a repeated time', async () => {
  const destination = recording(), pages = new Pages(destination);
  await pages.receive(answer(reply({ ...completed, rows: 3, range: [0, .5] }, data), 3), () => {});
  await pages.receive(answer(reply({ first: 2, count: 1, rows: 3, range: [0, .5], state: 'completed' },
    Float64Array.of(.5, 5, 6)), 1), () => {});
  expect(destination.extent).toEqual({ rows: 3, start: 0, end: .5 });
  expect([...destination.store!.read(0, 3, [1, 0])]).toEqual([0, .5, .5, 2, 1, 4, 3, 6, 5]);
});

it('recovers a truncated first page at every byte boundary', async () => {
  const bytes = reply(completed, data);
  for (let cut = 0; cut < bytes.length; cut++) {
    const destination = recording(), pages = new Pages(destination);
    await expect(pages.receive(answer(bytes.slice(0, cut), 1), () => {})).rejects.toBeInstanceOf(Interrupted);
    expect(destination.extent?.rows ?? 0).toBe(0);
    await pages.receive(answer(bytes, 1), () => {});
    expect(destination.extent?.rows).toBe(2);
  }
});

it('refuses malformed metadata, gaps, duplicate columns and excess data before committing', async () => {
  for (const bytes of [
    new Uint8Array([255, 255, 255, 255]), reply([]), reply(completed, new Float64Array(7)),
    ...[{ first: 1 }, { count: 3 }, { count: 0 }, { columns: [] }, { columns: ['v', 'v'] }, { columns: [1] },
      { range: null }, { state: 'failed' }, { solveSeconds: -1 }, { solveSeconds: '0.1' }, { rows: 1 << 24, count: 1 << 24 }]
      .map(change => reply({ ...completed, ...change }, data)),
  ]) {
    const destination = recording();
    await expect(new Pages(destination).receive(answer(bytes, 1), () => {})).rejects.toMatchObject({ code: 'protocol' });
    expect(destination.extent?.rows ?? 0).toBe(0);
  }
});

it('checks column identity on a retry from zero', async () => {
  const pages = new Pages(recording());
  await expect(pages.receive(answer(reply(completed)), () => {})).rejects.toBeInstanceOf(Interrupted);
  await expect(pages.receive(answer(reply({ ...completed, columns: ['a', 'v'] }, data)), () => {}))
    .rejects.toMatchObject({ code: 'protocol' });
});

it('accepts a row wider than the scratch target', async () => {
  const columns = Array.from({ length: 140_000 }, (_, i) => 'v' + i);
  const row = new Float64Array(columns.length + 1);
  row[columns.length] = 17;
  const destination = recording();
  await new Pages(destination).receive(answer(reply({ ...completed, columns, rows: 1, count: 1, range: [0, 0] }, row), 8191), () => {});
  expect(destination.store!.read(0, 1, [columns.length - 1])[1]).toBe(17);
});
