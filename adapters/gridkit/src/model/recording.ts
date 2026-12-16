import { outputIds, recordableOutputs, targetKey, targetOf, type CaseDocument, type ElementRecord, type Channel, type WantedOutput } from 'solver';

/** What a run records of a case: the outputs GridKit monitors of each element, and the column each is recorded in. */
export interface Recording {
  readonly channels: readonly Channel[];
  /** Each element's monitored outputs, by its identity: what GridKit reads as its `mon`. */
  readonly monitored: ReadonlyMap<string, readonly string[]>;
}

function recordedOutputs(document: CaseDocument, row: ElementRecord, wanted: readonly WantedOutput[]) {
  const target = targetOf(row), bus = target.collection === 'buses';
  const requested = new Set<string>();
  const add = (name: string) => requested.add(bus ? name.toLowerCase() : name);
  if (bus) { add(outputIds.voltage); add(outputIds.angle); }
  if (Array.isArray(row.value.mon)) for (const name of row.value.mon) if (typeof name === 'string') add(name);
  for (const want of wanted) if (want.collection === target.collection && (!want.class || want.class === target.class)) add(want.output);
  return recordableOutputs(document, target).filter(field => requested.has(bus ? field.name.toLowerCase() : field.name));
}

/** Output names the case already monitors, by class and by collection. */
export function monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>> {
  const targets = new Map<string, Set<string>>();
  for (const collection of ['buses', 'devices'] as const) {
    const all = new Set<string>();
    targets.set(targetKey({ collection }), all);
    for (const row of document.rows(collection)) {
      const key = targetKey(targetOf(row));
      let names = targets.get(key);
      // Rows of the same class share their default outputs. Only an explicit mon can add to them.
      if (names && !(Array.isArray(row.value.mon) && row.value.mon.length)) continue;
      if (!names) targets.set(key, names = new Set());
      for (const { name } of recordedOutputs(document, row, [])) {
        names.add(name);
        all.add(name);
      }
    }
  }
  return targets;
}

/** What GridKit records of `document` for views that read `wanted`. Refuses a case whose columns it could not tell apart. */
export function recordingOf(document: CaseDocument, wanted: readonly WantedOutput[]): Recording {
  if (!document.models) throw new Error('Connect to a solver to compile a case.');
  const channels: Channel[] = [], monitored = new Map<string, readonly string[]>();
  for (const collection of ['buses', 'devices'] as const) for (const row of document.rows(collection)) {
    const kind = String(row.value.class);
    if (collection === 'buses' ? !document.network.busClasses.has(kind) : !document.models.get(kind))
      throw new Error(`Unknown model: ${kind}.`);
    const label = String(collection === 'buses' ? row.value.number : row.value.id);
    if (/[,\r\n]/.test(label)) throw new Error(`GridKit cannot record ${label}: identifiers cannot contain commas or newlines.`);
    const outputs = recordedOutputs(document, row, wanted).sort((a, b) => a.name < b.name ? -1 : 1);
    monitored.set(row.ref.id, outputs.map(output => output.name));
    // GridKit writes every bus class's columns under Bus.
    const scope = collection === 'buses' ? 'Bus' : String(row.value.class);
    for (const { name, units, description } of outputs) channels.push({ column: `${scope}_${label}_${name}`, element: row.ref,
      output: name, unit: units, description, class: kind, label });
  }
  if (new Set(channels.map(channel => channel.column)).size !== channels.length) throw new Error('GridKit cannot record two elements under one identifier.');
  return { channels, monitored };
}
