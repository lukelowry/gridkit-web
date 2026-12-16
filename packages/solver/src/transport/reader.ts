import type { ResultReader, RowsReply } from '../results.js';
import type { SampleWindow } from './protocol.js';
import { Asker } from './reply.js';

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
