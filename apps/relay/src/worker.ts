import type { DurableObjectState, WebSocket } from '@cloudflare/workers-types';
import { approvalHeader } from 'protocol';
import { denied, empty, ended, headers, reject, resolve, routeRequest, unknown } from './http.ts';
import { Relay } from './relay.ts';

declare const WebSocketPair: new () => { 0: WebSocket; 1: WebSocket };
export default { fetch: routeRequest };

type Lease = { key: string; expires: number; browser?: string };
/** The code a browser's page shows and the host's terminal asks about: six digits of the browser's own cookie. */
const approvalOf = (browser: string) => String(parseInt(browser.slice(0, 8), 16) % 1_000_000).padStart(6, '0');

// Each object owns one host and binds one browser after the host accepts its manifest request.
export class Session {
  #lease: Lease | undefined;
  #host: WebSocket | undefined;
  #relay: Relay | undefined;
  #opening: { browser: string; abort: AbortController } | undefined;
  constructor(private state: DurableObjectState) {
    void state.blockConcurrencyWhile(async () => { this.#lease = await state.storage.get<Lease>('lease'); });
  }

  async alarm() {
    if (this.#host && this.#lease && this.#lease.expires > Date.now()) {
      // The host came back before the disconnect alarm. Keep the original session limit.
      await this.state.storage.setAlarm(this.#lease.expires);
      return;
    }
    await this.#revoke();
  }

  async #revoke() {
    this.#lease = undefined;
    this.#host?.close(4001, 'Session ended');
    this.#disconnect();
    await this.state.storage.deleteAll();
  }

  #disconnect() {
    this.#host = undefined;
    this.#relay?.close();
    this.#relay = undefined;
  }

  async #attach(request: Request) {
    const key = request.headers.get('Authorization');
    if (!key || !/^Bearer [0-9a-f]{64}$/.test(key)) return denied();
    if (this.#lease && this.#lease.key !== key) return reject(409, 'Solver session already registered.');
    if (request.method === 'DELETE') {
      if (!this.#lease) return unknown();
      await this.#revoke();
      return empty();
    }
    if (!this.#lease) {
      const expires = Date.now() + 8 * 60 * 60 * 1000;
      this.#lease = { key, expires };
      await this.state.storage.put('lease', this.#lease);
      await this.state.storage.setAlarm(expires);
    }
    this.#host?.close(1000, 'Reconnected');
    this.#disconnect();
    const { 0: client, 1: host } = new WebSocketPair();
    this.#host = host;
    const relay = this.#relay = new Relay(host);
    host.binaryType = 'arraybuffer';
    host.accept();
    const lost = () => {
      if (this.#host !== host || !this.#lease) return;
      this.#disconnect();
      // Allow heartbeat detection and the CLI's 30-second retry window even after an abrupt exit.
      this.state.waitUntil(this.state.storage.setAlarm(Math.min(this.#lease.expires, Date.now() + 60_000)));
    };
    host.addEventListener('close', lost);
    host.addEventListener('error', lost);
    host.addEventListener('message', event => {
      if (this.#host !== host) return;
      try {
        if (typeof event.data !== 'string') return relay.receive(event.data as ArrayBuffer);
        relay.control(JSON.parse(event.data));
      } catch {
        host.close(4002, 'Invalid solver message');
        lost();
      }
    });
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  async fetch(request: Request) {
    const result = resolve(request);
    if (!('operation' in result)) return result;
    const { url, operation } = result;
    if (this.#lease && this.#lease.expires <= Date.now()) return ended(410);
    if (operation === null) return this.#attach(request);
    const lease = this.#lease;
    if (!lease) return ended(404);
    if (!this.#host || !this.#relay) return reject(502, 'The solver is disconnected. Check the gconnect terminal.');
    const browser = request.headers.get('Cookie')?.match(/(?:^|;\s*)gridkit=([a-f0-9]{8}-[a-f0-9-]{27})(?:;|$)/)?.[1];
    const relay = this.#relay;
    if (lease.browser) {
      if (browser !== lease.browser) return ended(403);
      return relay.forward(request, operation);
    }

    // No files or study operations reach the host before it accepts this browser.
    if (operation.name !== 'manifest') return denied();
    const sameSiteFetch = request.headers.get('Sec-Fetch-Site') === 'same-origin'
      && request.headers.get('Sec-Fetch-Dest') === 'empty';
    if (!sameSiteFetch && request.headers.get('Origin') !== url.origin) return denied();
    // Prove the browser can return its cookie, and that its page holds the code to show, before asking the operator:
    // they allow the browser in front of them, and a lost manifest response is safe to retry without losing the session.
    const id = browser ?? crypto.randomUUID(), code = approvalOf(id);
    if (!browser || request.headers.get(approvalHeader) !== code) {
      const reply = new Headers({ ...headers, 'Retry-After': '1', [approvalHeader]: code });
      if (!browser) reply.set('Set-Cookie', 'gridkit=' + id + '; Path=' + url.pathname + '; HttpOnly; SameSite=Strict'
        + (url.protocol === 'https:' ? '; Secure' : ''));
      return new Response(null, { status: 202, headers: reply });
    }
    if (this.#opening && this.#opening.browser !== browser) return reject(409, 'A browser is already waiting for approval.');
    // A proxy may lose a disconnect. A retry from the same browser replaces
    // its pending request and cancels the old prompt using the normal abort frame.
    this.#opening?.abort.abort();
    const abort = new AbortController();
    this.#opening = { browser, abort };
    const signal = AbortSignal.any([request.signal, abort.signal]);
    try {
      const manifest = await relay.forward(new Request(request, { signal }), operation, code);
      if (manifest.status === 200 && !signal.aborted && this.#lease === lease && this.#relay === relay) {
        lease.browser = browser;
        await this.state.storage.put('lease', lease);
      }
      return manifest;
    } finally {
      if (this.#opening?.abort === abort) this.#opening = undefined;
    }
  }
}
