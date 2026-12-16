import { expect, it } from 'vitest';
import fixture from '../stream.json';
import type { Reply } from '../../src/transport/protocol.js';
import { rowsReply } from '../../src/http/frames.js';

function body(bytes: Uint8Array, fragment = bytes.length) {
  let offset = 0;
  return new ReadableStream<Uint8Array>({ pull(controller) {
    if (offset === bytes.length) { controller.close(); return; }
    controller.enqueue(bytes.slice(offset, offset+fragment)); offset = Math.min(bytes.length, offset+fragment);
  } });
}
/** A reply: its length-prefixed header, then its times and values. */
function reply(header: unknown, values = new Float64Array()) {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const bytes = new Uint8Array(4+json.length+values.byteLength);
  new DataView(bytes.buffer).setUint32(0, json.length, true);
  bytes.set(json, 4); bytes.set(new Uint8Array(values.buffer), 4+json.length);
  return bytes;
}
const answer = (bytes: Uint8Array, fragment?: number) => new Response(body(bytes, fragment));
const decoded = (text: string) => Uint8Array.from(Buffer.from(text, 'base64'));
const revision = { rows: 2, state: 'completed', range: [0, 1] };
async function partsOf(reply: Reply<unknown>) {
  const parts: ArrayBuffer[] = [];
  for await (const part of reply.parts) parts.push(part);
  return parts;
}

it('reads what the solver writes, across fragmented transport reads', async () => {
  const count = fixture.rows.length, rows = await rowsReply(answer(decoded(fixture.reply), 3), { columns: fixture.columns, from: 0, maxBytes: 4096 });
  expect(rows.header).toMatchObject({ rows: count, state: 'completed', range: [0, count - 1], first: 0, count });
  const [part] = await partsOf(rows);
  expect([...new Float64Array(part!, 0, count)]).toEqual(fixture.rows.map(row => row[0]));
  expect([...new Float64Array(part!, 8 * count, count)]).toEqual(fixture.rows.map(row => row[1]));
});

it('refuses a truncated reply, an unreadable header, and more than it asked for, before holding it', async () => {
  const whole = reply({ ...revision, first: 0, count: 2 }, Float64Array.of(0, 1, 10, 20));
  const read = (bytes: Uint8Array, maxBytes = 4096) => rowsReply(answer(bytes), { columns: ['v'], from: 0, maxBytes });
  await expect(read(whole.slice(0, -1))).rejects.toMatchObject({ code: 'protocol' });
  await expect(read(new Uint8Array(4))).rejects.toMatchObject({ code: 'protocol' });
  await expect(read(whole, 16)).rejects.toMatchObject({ code: 'protocol' });
  const broken = new Uint8Array(8); new DataView(broken.buffer).setUint32(0, 4, true); broken.set([123, 123, 123, 123], 4);
  await expect(read(broken)).rejects.toMatchObject({ code: 'protocol' });
  await expect(read(whole.slice(0, 2))).rejects.toMatchObject({ code: 'protocol' });
});

it('rejects contradictory sample windows and surplus bytes', async () => {
  const query = { columns: ['voltage'], from: 0, count: 1, maxBytes: 4096 };
  for (const header of [{ state: 'unknown' }, { range: [1, 0] }, { range: null }, { count: -1 }, { first: 1 }, { count: 2 }]) {
    await expect(rowsReply(answer(reply({ ...revision, first: 0, count: 1, ...header })), query)).rejects.toMatchObject({ code: 'protocol' });
  }
  await expect(rowsReply(answer(reply({ ...revision, first: 0, count: 0 }, Float64Array.of(9)), 1), query)).rejects.toMatchObject({ code: 'protocol' });
});
