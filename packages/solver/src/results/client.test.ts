import { expect, it, vi } from 'vitest';
import { answerRequests } from '../requests.js';
import type { ResultsCommand } from './protocol.js';
import { RunResults } from './client.js';

it('keeps one batch ahead on the recording port and stops the feed on cancellation', async () => {
  const { port1, port2 } = new MessageChannel(), abort = new AbortController();
  const seen: string[] = [];
  answerRequests<ResultsCommand>(port2, command => {
    seen.push(command.kind);
    return command.kind === 'follow' || command.kind === 'next' ? { next: 1 } : null;
  });
  const results = new RunResults(port1, 1024, { baseHz: 60, events: [], angles: [] });
  try {
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const apply = vi.fn(() => gate);
    const reading = results.follow([], abort.signal, apply);
    await vi.waitFor(() => expect(seen).toEqual(['open', 'follow', 'next']));
    abort.abort();
    finish();
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(apply).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(seen.at(-1)).toBe('stop'));
    results.close();
    await vi.waitFor(() => expect(seen.at(-1)).toBe('close'));
  } finally { results.close(); port2.close(); }
});

it('sends the table layout once and rejects outstanding reads on close', async () => {
  const { port1, port2 } = new MessageChannel(), signal = new AbortController().signal;
  const columns = ['v'], layouts: unknown[] = [];
  answerRequests<ResultsCommand>(port2, command => {
    if (command.kind !== 'tableValues') return;
    layouts.push(command.columns);
    return Float64Array.of(1);
  });
  const results = new RunResults(port1, 1024, { baseHz: 60, events: [], angles: [] });
  try {
    await results.tableValues(columns, { at: 1 }, signal);
    await results.tableValues(columns, { at: 2 }, signal);
    expect(layouts).toEqual([columns, undefined]);
    const pending = results.valuesAt(columns, { at: 3 }, signal);
    results.close();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  } finally { results.close(); port2.close(); }
});
