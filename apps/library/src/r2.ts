import { fileResponse, unsatisfied, type Storage } from './server.ts';

interface LibraryObject {
  readonly httpEtag: string;
  readonly uploaded: Date;
  readonly size: number;
  readonly httpMetadata?: { readonly contentType?: string };
  /** The bytes a ranged read asked for, as R2 parsed the Range header. */
  readonly range?: { readonly offset?: number; readonly length?: number; readonly suffix?: number };
  readonly body?: ReadableStream;
}

/** The R2 operations needed to read the library. */
export interface Bucket {
  list(options: { cursor?: string }): Promise<{
    readonly objects: readonly { readonly key: string; readonly size: number }[];
    readonly truncated: boolean;
    readonly cursor?: string;
  }>;
  /**
   * A file, without its body where `onlyIf`'s preconditions fail, and with only the bytes `range`'s Range header names; null
   * where there is none. Throws an error ending in `(10039)` for a range past the file's end.
   */
  get(key: string, options: { onlyIf: Headers; range?: Headers }): Promise<LibraryObject | null>;
  head(key: string): Promise<{ readonly size: number } | null>;
}

export function r2(bucket: Bucket): Storage {
  return {
    async inventory(signal) {
      const entries = [];
      let cursor: string | undefined;
      do {
        signal.throwIfAborted();
        const page = await bucket.list(cursor ? { cursor } : {});
        for (const { key, size } of page.objects) entries.push({ path: key, size });
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return entries;
    },
    async read(key, request) {
      const { headers } = request;
      const onlyIf = new Headers();
      for (const name of ['If-Match', 'If-None-Match']) {
        const value = headers.get(name);
        if (value !== null) onlyIf.set(name, value);
      }
      const range = headers.has('Range') && !headers.has('If-Range');
      let file: LibraryObject | null;
      try {
        file = await bucket.get(key, { onlyIf, ...range && { range: headers } });
      } catch (cause) {
        if (!(cause instanceof Error && cause.message.endsWith('(10039)'))) throw cause;
        const found = await bucket.head(key);
        return found ? unsatisfied(found.size) : null;
      }
      if (!file) return null;
      const response = fileResponse(key, request, {
        etag: file.httpEtag, modified: file.uploaded, size: file.size, type: file.httpMetadata?.contentType,
      }, () => {
        if (!file.body) throw new Error('R2 omitted the requested file.');
        return file.body;
      }, range ? partOf(file) : undefined);
      if (!response.body) await file.body?.cancel();
      return response;
    },
  };
}

/** The bytes R2 served for a range, clipped at the end of the object. */
function partOf({ range, size }: LibraryObject) {
  if (!range) return;
  const start = range.suffix === undefined ? range.offset ?? 0 : Math.max(size - range.suffix, 0);
  const length = Math.min(range.length ?? size - start, size - start);
  return length > 0 ? { start, length } : undefined;
}
