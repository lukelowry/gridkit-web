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

/** The width a field's column starts from in State: a number's holds any reading, so that none moves as a run plays. */
const reading = ({ kind }: FieldInfo) => kind === 'number' ? 112 : columnWidth.min;

/**
 * What a state gives each element of a class, then every output a run can record of it, those `recorded` first and on screen. A
 * calculated one waits to be asked for.
 */
export function stateColumns(document: CaseDocument, target: ElementTarget, state: readonly FieldInfo[], recorded: readonly string[]) {
  const outputs = signalsOf(document)(target).filter(({ id }) => sampledName(id) !== null);
  return [...state.map(field => columnOf(field, true, reading(field))), ...ordered(outputs, recorded, ({ id }) => signalName(id))
    .map(field => columnOf(field, signalSource(field.id) === 'Monitor' && recorded.includes(signalName(field.id)), reading(field)))];
}
