import { packedFile } from 'formats/test/files.ts';
import { testModels } from 'formats/test/models.ts';
import { onTestFinished } from 'vitest';
import { openCase } from '../src/open.svelte.js';
import { serveCase } from '../src/worker.js';
import fixture from 'formats/test/small.case.json';

/** The small case, with two buses, as `example.case.msgpack`. */
export const smallCase = () => packedFile('example.case.msgpack', fixture);

/** A case worker served in this thread, where Node has no `Worker`: the port `openCase` asks it on. */
export function caseWorker() {
  const { port1, port2 } = new MessageChannel();
  serveCase(port2);
  return port1;
}

/** `value` open as a case, closed with the test. */
export async function openTestCase(value: unknown = fixture, models = testModels) {
  const opened = await openCase(packedFile('example.case.msgpack', value), caseWorker(), new AbortController().signal, models);
  onTestFinished(() => opened.close());
  return opened;
}
