import { signalName, signalSource, signalsOf, sampledName } from 'case';
import type { CaseDocument, ElementTarget, FieldInfo } from 'formats';
import { derivedOutput } from 'solver';
import { columnWidth, type TableColumn } from 'ui';

/** A column a table can show, and whether it does. */
export interface Column extends TableColumn { readonly visible: boolean }

export const classColumn: Column = { key: 'class', label: 'Class', width: columnWidth.min, visible: true };
export const nameColumn: Column = { key: 'name', label: 'Name', width: columnWidth.min, visible: true };

/** A field's column, headed by its own name. A calculated one has a menu that says how. */
function columnOf({ id, kind }: FieldInfo, visible = true, width: number = columnWidth.min): Column {
  const source = signalSource(id), name = signalName(id), derived = source === 'Derived' ? derivedOutput(name) : undefined;
  return { key: id, label: derived?.label ?? name, group: id.startsWith('ports.') ? 'Connections' : source, width, visible,
    numeric: kind === 'number' || kind === 'reference', ...kind === 'number' && { precision: 6 }, ...derived && { menu: true } };
}

/** `items` with those `keys` name first, in its order. */
export function ordered<T>(items: readonly T[], keys: readonly string[], keyOf: (item: T) => string): T[] {
  const places = new Map(keys.map((key, at) => [key, at])), place = (item: T) => places.get(keyOf(item)) ?? keys.length;
  return items.toSorted((a, b) => place(a) - place(b));
}

/** What the case gives each element of a class: its connections, by number, then its parameters. */
export const caseColumns = (document: CaseDocument, target: ElementTarget) =>
  ['ports.', 'params.'].flatMap(prefix => document.fields(target).filter(({ id }) => id.startsWith(prefix))).map(field => columnOf(field));

/** A field's column in State. A number's holds any reading, each to the same digits, so that nothing moves as a run plays. */
const readingOf = (field: FieldInfo, visible: boolean): Column =>
  field.kind === 'number' ? { ...columnOf(field, visible, 112), steady: true } : columnOf(field, visible);

/**
 * What a run `recorded` of each element of a class, on screen but for what is calculated of it, then what a state gives it, then
 * every other output a run can record.
 */
export function stateColumns(document: CaseDocument, target: ElementTarget, state: readonly FieldInfo[], recorded: readonly string[]) {
  const outputs = ordered(signalsOf(document)(target).filter(({ id }) => sampledName(id) !== null), recorded, ({ id }) => signalName(id))
    .map(field => readingOf(field, signalSource(field.id) === 'Monitor' && recorded.includes(signalName(field.id))));
  const ran = outputs.filter(({ key }) => recorded.includes(signalName(key)));
  return [...ran, ...state.map(field => readingOf(field, true)), ...outputs.slice(ran.length)];
}
