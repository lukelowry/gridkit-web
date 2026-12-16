import type { ResultReader, RowsReply } from '../results.js';
import type { SampleWindow } from './protocol.js';
import { answer, Asker } from './reply.js';

/** Share a reader over a dedicated port. Closing the port leaves the original reader running. */
export function serveReader(port: MessagePort, reader: ResultReader) {
  answer(port, async (question, signal) => {
    if (question.op !== 'rows') throw new Error('Expected a row request.');
    const { samples: { first, times, values }, ...revision } = await reader.rows(question.query, signal);
    let buffer: ArrayBuffer;
    if (times.buffer instanceof ArrayBuffer && times.buffer === values.buffer && times.byteOffset === 0 &&
        values.byteOffset === times.byteLength && times.byteLength + values.byteLength === times.buffer.byteLength) {
      buffer = times.buffer;
    } else {
      const packed = new Float64Array(times.length + values.length);
      packed.set(times);
      packed.set(values, times.length);
      buffer = packed.buffer;
    }
    return { header: { ...revision, first, count: times.length } satisfies SampleWindow, parts: [buffer] };
  });
}

export function openReader(port: MessagePort): ResultReader {
  const asker = new Asker(port);
  return {
    async rows(query, signal): Promise<RowsReply> {
      const { header: { first, count, ...revision }, parts } = await asker.ask<SampleWindow>({ op: 'rows', query }, signal);
      let buffer = new ArrayBuffer(0);
      for await (const part of parts) buffer = part;
      // Views of the part the rows arrive in: read where they lie, never copied out.
      const { columns } = query, times = new Float64Array(buffer, 0, count), values = new Float64Array(buffer, 8 * count, count * columns.length);
      return { ...revision, samples: { first, columns, times, values } };
    },
    close: () => asker.close(),
  };
}
