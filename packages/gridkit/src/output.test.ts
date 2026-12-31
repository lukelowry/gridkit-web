import { afterEach, expect, it, vi } from 'vitest';
import type { EngineEvent } from 'solver';
import { Output } from './output.js';

afterEach(() => { vi.restoreAllMocks(); });
const one = [{ class: 'Bus', variables: ['Vm'], ids: ['1'] }], two = [{ class: 'Bus', variables: ['Va', 'Vm'], ids: ['1'] }];

/** An Output on a clock the test moves, and what it sends, with what each send moves. */
function outputOf() {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const sent: { event: EngineEvent; moved?: Transferable[] | undefined }[] = [];
  return { output: new Output((event, moved) => { sent.push({ event, moved }); }), sent, wait: (ms: number) => { now += ms; } };
}
/** A recording as GridKit writes it: its header line, then its rows as doubles. */
function recordingOf(header: unknown, ...values: number[]) {
  const line = new TextEncoder().encode(`${JSON.stringify(header)}\n`), bytes = new Uint8Array(line.length + 8 * values.length);
  bytes.set(line); bytes.set(new Uint8Array(Float64Array.from(values).buffer), line.length);
  return bytes;
}
const end: EngineEvent = { kind: 'end' }, untrusted = (message: string): EngineEvent => ({ kind: 'end', error: { code: 'output', message } });

it('reads a header however it is split, and transfers exactly the completed rows on a timed flush', () => {
  // A header, then three rows of 24 bytes.
  const { output, sent, wait } = outputOf(), bytes = recordingOf(two, 0, 1, 2, 1, 3, 4, 2, 5, 6), rowsAt = bytes.length - 72;
  output.write(bytes.subarray(0, 3));
  output.write(bytes.subarray(3, rowsAt + 30));
  expect(sent.map(({ event }) => event)).toEqual([{ kind: 'fields', fields: two }]);
  wait(50);
  output.write(bytes.subarray(rowsAt + 30, rowsAt + 60));
  const { event, moved } = sent[1]!, { rows } = event as Extract<EngineEvent, { kind: 'rows' }>;
  expect({ rows: [...rows], size: rows.byteLength, moved }).toEqual({ rows: [0, 1, 2, 1, 3, 4], size: 48, moved: [rows.buffer] });
  output.write(bytes.subarray(rowsAt + 60));
  expect(sent).toHaveLength(2);
  output.end();
  expect(sent.slice(2).map(({ event }) => event)).toEqual([{ kind: 'rows', rows: Float64Array.of(2, 5, 6) }, end]);
});

it('keeps complete batches row-aligned across writes wider than the target', () => {
  const { output, sent } = outputOf(), input = Float64Array.from({ length: 300_000 }, (_, i) => i);
  output.write(recordingOf(two));
  output.write(new Uint8Array(input.buffer));
  output.end();
  const rows = sent.map(({ event }) => event).filter(event => event.kind === 'rows');
  expect(rows).toHaveLength(3);
  expect(rows.every(event => event.rows.length % 3 === 0 && event.rows.buffer.byteLength <= 1 << 20)).toBe(true);
  expect(rows.flatMap(event => [...event.rows])).toEqual([...input]);
});

it('refuses a recording it cannot trust from a GridKit that succeeded, and reads none of it after', () => {
  const invalid = [untrusted('The recording header is invalid.')], cut = untrusted('The recording ends in an incomplete row.'), fields: EngineEvent = { kind: 'fields', fields: one };
  for (const [bytes, said] of [
    [recordingOf([], 0, 1), invalid], [recordingOf(['Bus_1_Vm'], 0, 1), invalid], [recordingOf([{ class: 'Bus', variables: ['Vm'], ids: [] }], 0, 1), invalid],
    [new TextEncoder().encode('t,Bus_1_Vm\n'), invalid],
    [recordingOf(one, 0, 1, 2), [fields, { kind: 'rows', rows: Float64Array.of(0, 1) }, cut]],
    [recordingOf(one, 0, 1).subarray(0, -3), [fields, cut]],
    [new TextEncoder().encode('[{'), [untrusted('The recording ends in its header.')]],
    [new Uint8Array(), [end]],
  ] as [Uint8Array, EngineEvent[]][]) {
    const { output, sent } = outputOf();
    output.write(bytes);
    output.end();
    expect(sent.map(({ event }) => event), new TextDecoder().decode(bytes)).toEqual(said);
  }
});

it('says why GridKit failed, rather than that its recording was cut short', () => {
  const error = { code: 'simulation', message: 'Aborted(OOM)' };
  for (const [bytes, read] of [
    [recordingOf(one, 0, 1, 2), [{ kind: 'fields', fields: one }, { kind: 'rows', rows: Float64Array.of(0, 1) }]],
    [new TextEncoder().encode('[{'), []],
  ] as [Uint8Array, EngineEvent[]][]) {
    const { output, sent } = outputOf();
    output.write(bytes);
    output.end(error);
    expect(sent.map(({ event }) => event)).toEqual([...read, { kind: 'end', error }]);
  }
});
