import type { WebSocket } from '@cloudflare/workers-types';
import { manifestHeader, manifestPattern, relay, type Operation } from 'protocol';
import { headers, reject } from './http.ts';

// Frames start with a big-endian request ID. Consuming a frame returns one credit.
const { window, frameBytes, maxTransfers, timeoutSeconds } = relay;
type Control = { op: string; id: number; status: number; manifest: string };
type Transfer = {
  data(bytes: Uint8Array): void;
  control(message: Control): void;
  abort(): void;
};

export class Relay {
  #next = 0;
  #pending = new Map<number, Transfer>();
  constructor(private readonly socket: WebSocket) {}

  control(message: Control) {
    this.#pending.get(message.id)?.control(message);
  }

  receive(data: ArrayBuffer) {
    if (data.byteLength < 5 || data.byteLength > 4 + frameBytes) throw new Error('Invalid frame');
    this.#pending.get(new DataView(data).getUint32(0))?.data(new Uint8Array(data, 4));
  }

  close() {
    for (const transfer of this.#pending.values()) transfer.abort();
  }

  /** `approval` is the code of a browser the host has yet to allow: the host asks its operator before it answers. */
  forward(request: Request, operation: Operation, approval = ''): Promise<Response> | Response {
    if (this.#pending.size >= maxTransfers) return reject(429, 'Too many pending solver requests.');
    const id = ++this.#next;
    const send = (op: string) => this.socket.send(JSON.stringify({ op, id }));
    const input = request.body?.getReader();
    let credits = window, remaining = window, resume: (() => void) | undefined;
    let writer: WritableStreamDefaultWriter<Uint8Array> | undefined, answered = false;
    let finish!: (reply: Response) => void;
    const response = new Promise<Response>(resolve => { finish = resolve; });
    const end = () => {
      this.#pending.delete(id);
      request.signal.removeEventListener('abort', abort);
      clearTimeout(timer);
      resume?.();
      void input?.cancel().catch(() => {});
    };
    const abort = () => {
      if (!this.#pending.has(id)) return;
      end();
      if (this.socket.readyState === 1) send('abort');
      if (writer) void writer.abort(new Error('Solver transfer interrupted.')).catch(() => {});
      else finish(reject(502, 'Connection to the solver interrupted.'));
    };
    const timer = setTimeout(abort, timeoutSeconds * 1000);
    this.#pending.set(id, {
      abort,
      data: bytes => {
        if (!writer || --remaining < 0) return abort();
        void writer.write(bytes).then(() => {
          if (this.#pending.has(id)) { remaining++; send('credit'); }
        }).catch(abort);
      },
      control: ({ op, status, manifest }) => {
        if (op === 'credit') {
          if (++credits > window) return abort();
          resume?.();
        } else if (op === 'headers' && !answered && status >= 200 && status < 600 && !(status >= 300 && status < 400)) {
          answered = true;
          const reply = new Headers(headers);
          if (manifest && manifestPattern.test(manifest)) reply.set(manifestHeader, manifest);
          if (status >= 400) reply.set('Content-Type', 'application/json');
          else if (operation.media) reply.set('Content-Type', operation.media);
          let body = null;
          if (status !== 204 && status !== 205) {
            const stream = new TransformStream<Uint8Array, Uint8Array>();
            writer = stream.writable.getWriter();
            void writer.closed.catch(abort);
            body = stream.readable;
          }
          finish(new Response(body, { status, headers: reply }));
        } else if (op === 'end' && answered) {
          end();
          void writer?.close().catch(() => {});
        } else abort();
      },
    });
    if (request.signal.aborted) { abort(); return response; }
    request.signal.addEventListener('abort', abort, { once: true });
    this.socket.send(JSON.stringify({ op: 'request', id, method: operation.method, path: operation.target,
      ...approval ? { approval } : {}, manifest: request.headers.get(manifestHeader) ?? '' }));
    const upload = async () => {
      if (input) for (;;) {
        const part = await input.read();
        if (part.done) break;
        for (let offset = 0; offset < part.value.length; offset += frameBytes) {
          if (!credits) await new Promise<void>(resolve => { resume = resolve; });
          if (!this.#pending.has(id)) return;
          const bytes = part.value.subarray(offset, offset + frameBytes);
          const frame = new Uint8Array(4 + bytes.length);
          new DataView(frame.buffer).setUint32(0, id);
          frame.set(bytes, 4);
          credits--;
          this.socket.send(frame);
        }
      }
      if (this.#pending.has(id)) send('end');
    };
    void upload().catch(abort);
    return response;
  }
}
