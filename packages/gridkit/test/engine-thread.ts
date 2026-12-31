import { registerHooks } from 'node:module';
import { parentPort } from 'node:worker_threads';

// The engine's worker, as it is, in a Node thread: its imports name the built .js files, and it hears and answers through `self`.
registerHooks({ resolve: (name, context, next) =>
  next(name.startsWith('.') && context.parentURL?.endsWith('.ts') ? name.replace(/\.js$/, '.ts') : name, context) });
const scope = globalThis as unknown as { self: unknown; postMessage: unknown; onmessage(event: { data: unknown }): void };
scope.self = scope;
scope.postMessage = (message: unknown, { transfer = [] }: { transfer?: ArrayBuffer[] } = {}) => parentPort!.postMessage(message, transfer);
await import('../src/engine.worker.ts');
parentPort!.on('message', data => scope.onmessage({ data }));
