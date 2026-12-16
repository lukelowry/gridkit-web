import { expect, it } from 'vitest';
import { receive, statusOf } from '../../src/http/frames.js';
import { Recording } from '../../src/storage/recording.js';
import { memoryRows } from '../../src/storage/memory.js';

function body(bytes: Uint8Array, fragment = bytes.length) {
  let offset = 0;
  return new ReadableStream<Uint8Array>({ pull(controller) {
    if (offset === bytes.length) { controller.close(); return; }
    controller.enqueue(bytes.slice(offset, offset+fragment)); offset = Math.min(bytes.length, offset+fragment);
  } });
}

function reply(header: unknown, values = new Float64Array()) {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const bytes = new Uint8Array(4+json.length+values.byteLength);
  new DataView(bytes.buffer).setUint32(0, json.length, true);
  bytes.set(json, 4); bytes.set(new Uint8Array(values.buffer), 4+json.length);
  return bytes;
}
const answer = (bytes: Uint8Array, fragment?: number) => new Response(body(bytes, fragment));
const recording = () => new Recording(memoryRows({ used: 0 }));

it('commits complete FP64 rows across fragmented transfers', async () => {
  const destination = recording();
  await receive(answer(reply(['v', 'a'], Float64Array.of(0, 1, 2, .5, 3, 4)), 3), destination, 2, () => {});
  await receive(answer(new Uint8Array(Float64Array.of(1, 5, 6).buffer), 5), destination, 1, () => {});
  expect(destination.extent).toEqual({ rows: 3, start: 0, end: 1 });
  expect([...destination.store!.read(0, 3, [1, 0])]).toEqual([0, .5, 1, 2, 1, 4, 3, 6, 5]);
});

it('rejects incomplete or oversized replies and invalid column names before committing the final batch', async () => {
  for (const bytes of [
    new Uint8Array([255, 255, 255, 255]), reply([]), reply(['v', 'v']), reply([1]), reply(['']),
    reply(['v'], Float64Array.of(0)), reply(['v'], Float64Array.of(0, 1, 2)),
  ]) {
    const destination = recording();
    await expect(receive(answer(bytes, 1), destination, 1, () => {})).rejects.toMatchObject({ code: 'protocol' });
    expect(destination.extent?.rows ?? 0).toBe(0);
  }
});

it('publishes whole batches for live readers without marking a truncated transfer complete', async () => {
  const destination = recording();
  const rows = 1 << 16, data = new Float64Array(rows * 2 + 1);
  for (let i = 0; i < rows; i++) data[i * 2] = i;
  const seen: number[] = [];
  const stream = receive(answer(reply(['v'], data), 8191), destination, rows + 1, () => {
    destination.publish();
    seen.push(destination.extent!.rows);
  });
  await expect(stream).rejects.toMatchObject({ code: 'protocol' });
  expect(seen).toEqual([rows]);
  expect(destination.ended).toBe(false);
  expect(destination.extent?.end).toBe(rows - 1);
});

it('rejects invalid engine durations', () => {
  for (const solveSeconds of [-1, NaN, Infinity, '0.1']) {
    expect(() => statusOf({ sequence: 1, state: 'completed', rows: 1, range: [0, 0], solveSeconds })).toThrow();
  }
});
