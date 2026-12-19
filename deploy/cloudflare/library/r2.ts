import { fileResponse, inventoryFile, type Storage } from 'library';
import catalog from './catalog.json' with { type: 'json' };

interface LibraryObject {
  readonly httpEtag: string;
  readonly uploaded: Date;
  readonly size: number;
  readonly httpMetadata?: { readonly contentType?: string };
  readonly body?: ReadableStream;
}

export interface Bucket {
  get(key: string, options: { onlyIf: Headers }): Promise<LibraryObject | null>;
  head(key: string): Promise<LibraryObject | null>;
}

export function r2(bucket: Bucket): Storage {
  return {
    async read(key, request) {
      if (key !== inventoryFile && !Object.hasOwn(catalog, key)) return null;
      const onlyIf = new Headers();
      for (const name of ['If-Match', 'If-None-Match']) {
        const value = request.headers.get(name);
        if (value !== null) onlyIf.set(name, value);
      }
      const file = request.method === 'HEAD' ? await bucket.head(key) : await bucket.get(key, { onlyIf });
      if (!file) return null;
      const response = fileResponse(key, request, {
        etag: file.httpEtag, modified: file.uploaded, size: file.size, type: file.httpMetadata?.contentType,
      }, () => {
        if (!file.body) throw new Error('R2 omitted the requested file.');
        return file.body;
      });
      if (!response.body) await file.body?.cancel();
      return response;
    },
  };
}
