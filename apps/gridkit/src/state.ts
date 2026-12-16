import { freezeJson, record, stateOf, type CaseDocument, type State, type StateIssue } from 'solver';

/** A state file's text as a state: checked, and deeply frozen where it lies, never copied. */
export function parseState(text: string): State {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('The state file does not contain valid JSON.'); }
  const state = record(value);
  if (!state) throw new Error('state: Expected an object.');
  if (!record(state.header)) throw new Error('header: Expected an object.');
  for (const group of ['buses', 'devices'] as const) {
    const entries = record(state[group] ??= {});
    if (!entries) throw new Error(`${group}: Expected an object.`);
    for (const key in entries) if (!record(entries[key])) throw new Error(`${group}.${key}: Expected an object.`);
  }
  return freezeJson(state) as unknown as State;
}

const counted = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** Where `state` would not start `document` as it says: buses it leaves flat, entries for no element, values models refuse. */
export function stateIssues(document: CaseDocument, state: State): StateIssue[] {
  const issues: StateIssue[] = [], buses = document.rows('buses'), devices = document.rows('devices');
  const flat = buses.filter(row => !Object.hasOwn(state.buses, String(row.value.number)));
  if (flat.length) issues.push({ ref: flat[0]!.ref, message: `${counted(flat.length, 'bus has', 'buses have')} no state.` });

  const numbers = new Set(buses.map(row => String(row.value.number))), ids = new Set(devices.map(row => String(row.value.id)));
  const strangers = [...Object.keys(state.buses).filter(key => !numbers.has(key)).map(key => `bus ${key}`),
    ...Object.keys(state.devices).filter(key => !ids.has(key)).map(key => `device ${key}`)];
  if (strangers.length) issues.push({ ref: null,
    message: `${counted(strangers.length, 'entry names', 'entries name')} no element of this case, such as ${strangers[0]}.` });

  let refused = 0, first: StateIssue | undefined;
  for (const row of [...buses, ...devices]) {
    const values = stateOf(state, row);
    if (!values) continue;
    const kind = String(row.value.class), isBus = row.ref.collection === 'buses';
    const fields = isBus ? document.network.busState : document.models?.get(kind)?.initial_values ?? [];
    for (const field of fields) {
      const value = values[field.name];
      if (!isBus && value === undefined) continue;
      let message: string | undefined;
      if (isBus && typeof value !== 'number') message = 'Enter a number.';
      else if (!isBus && kind === 'Branch' && field.name === 'in_service' && typeof value !== 'boolean') message = 'Enter a boolean.';
      else if (!isBus && kind === 'Branch' && field.name === 'tap' && !(typeof value === 'number' && value > 0)) message = 'Tap ratio must be greater than zero.';
      else if (typeof value !== 'number' && typeof value !== 'boolean') message = 'Enter a number or boolean.';
      if (message) {
        refused++;
        first ??= { ref: row.ref, message: `${kind} ${isBus ? row.value.number : row.value.id}, ${field.description}: ${message}` };
      }
    }
  }
  if (first) issues.push(refused === 1 ? first : { ...first, message: `${first.message} (${counted(refused, 'value', 'values')} in all)` });
  return issues;
}

export function offlineDevices(state: State) {
  return Object.keys(state.devices).filter(name => state.devices[name]?.in_service === false);
}
