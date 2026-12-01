import { serializeCaseRow, type Bus, type Device } from '../case.js';
import { writePorts } from '../connections.js';
import type { CaseDocument } from '../document.js';
import { recordingOf, type Channel, type Recording, type WantedOutput } from './recording.js';
import { runDefaults, type Study } from './study.js';

/** The case file of a run: named for one case and one recording of it, and written only when a solver asks for it. */
export interface CaseFile { readonly name: string; open(): Blob }

/** A case as GridKit runs it: the element each recorded column belongs to, and the case file that records them. */
export interface Compiled { readonly channels: readonly Channel[]; readonly file: CaseFile }

/**
 * `document` as GridKit reads it. GridKit reads what to record from the case itself, each element's `mon`, and labels a bus's
 * columns by its name, so this is the case for one recording: its buses named by their numbers, which are unique.
 */
function caseFile(document: CaseDocument, { monitored }: Recording): Blob {
  const { header, params } = document.info;
  const rows = { buses: document.rows('buses'), devices: document.rows('devices'), signals: document.rows('signals') };
  const numbers = new Map([...rows.buses, ...rows.signals].map(row => [row.ref.id, document.number(row.ref)]));
  const parts = [`{"header":${JSON.stringify(header)},"params":${JSON.stringify(params)}`];
  for (const collection of ['buses', 'devices', 'signals'] as const) {
    parts.push(`,"${collection}":[`);
    rows[collection].forEach((row, index) => {
      if (index) parts.push(',');
      const value: Record<string, unknown> = { ...writePorts(row, connection => typeof connection === 'number' ? connection : numbers.get(connection.id)!) };
      if (collection === 'signals') { parts.push(JSON.stringify(value)); return; }
      // GridKit labels bus columns by name, which need not be unique (WECC240 repeats names); the number is.
      if (collection === 'buses') value.name = String(value.number);
      value.mon = monitored.get(row.ref.id) ?? [];
      parts.push(serializeCaseRow(value as unknown as Bus | Device));
    });
    parts.push(']');
  }
  parts.push('}');
  return new Blob(parts, { type: 'application/json' });
}

/** Each document as it was last compiled, and the recording it was compiled for. */
const kept = new WeakMap<CaseDocument, { readonly recording: string; readonly compiled: Compiled }>();

/**
 * `document` as GridKit records `wanted` of it. Kept for the document's last recording: another run of the same case names the
 * same file, which its solver already holds, so the case is neither written nor sent again.
 */
export function compile(document: CaseDocument, wanted: readonly WantedOutput[]): Compiled {
  const recording = JSON.stringify(wanted.map(want => [want.collection, want.class ?? null, want.output]).sort());
  const last = kept.get(document);
  if (last?.recording === recording) return last.compiled;
  const recorded = recordingOf(document, wanted);
  const compiled: Compiled = { channels: recorded.channels, file: { name: `${crypto.randomUUID()}.case.json`, open: () => caseFile(document, recorded) } };
  kept.set(document, { recording, compiled });
  return compiled;
}

/**
 * `study` as the solver file of a run of `files`, each by name: its case, and the state it starts from where it has one. GridKit's
 * own defaults stand where the study leaves them blank.
 */
export function solverFile(study: Study, files: { readonly case: string; readonly state?: string | undefined }) {
  // GridKit hands max_steps to IDA, whose 0 means its own 500 steps between outputs: unless the study limits it, IDA takes what it needs.
  return { events: [], ...structuredClone(study),
    rel_tol: study.rel_tol ?? runDefaults.rel_tol, abs_tol: study.abs_tol ?? runDefaults.abs_tol, max_steps: study.max_steps ?? runDefaults.max_steps,
    system_model_file: files.case, ...files.state !== undefined && { state_file: files.state } };
}
