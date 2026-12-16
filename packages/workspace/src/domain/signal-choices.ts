import { comparisonLabel, errorMeasures, originOf, pinnedName, signalLabel, signalName, signalSource, signalSources } from './signals.js';
import type { Command, Submenu } from '../menu.js';

type Choice = Command | Submenu;
interface Field {
  plain: Command[];
  solvers: Command[];
  pairs: Map<string, Command[]>;
}

function submenu(label: string, items: Choice[]): Submenu {
  const selected = items.some(item => 'groups' in item ? item.selected : item.checked);
  return { label, groups: [items], selected };
}

function choices(output: string, { plain, solvers, pairs }: Field): Choice[] {
  if (!solvers.length && !pairs.size) return plain;
  const label = plain[0]?.label ?? signalLabel(output);
  if (pairs.size) return [submenu(label, Array.from(pairs, ([pair, measures]) => submenu(pair, measures)))];
  if (solvers.length === 1) return [{ ...(plain[0]?.checked ? plain[0] : solvers[0]!), label }];
  return [submenu(label, [...plain.map(command => ({ ...command, label: 'Follow reference' })), ...solvers])];
}

/** A field stays flat until it has several sources. Maps and columns share the same choices. */
export function signalChoices<T>(items: readonly T[], fieldOf: (item: T) => string, choice: (item: T) => Command,
  names?: ReadonlyMap<string, string>) {
  const groups = new Map<string, Map<string, Field>>();
  const name = (address: string) => names?.get(address) ?? address;
  for (const item of items) {
    const id = fieldOf(item), source = signalSource(id), command = choice(item);
    const origin = originOf(pinnedName(id) ?? ''), output = origin?.output ?? signalName(id);
    let fields = groups.get(source);
    if (!fields) groups.set(source, fields = new Map());
    let field = fields.get(output);
    if (!field) fields.set(output, field = { plain: [], solvers: [], pairs: new Map() });
    if (!origin) field.plain.push(command);
    else if (origin.kind === 'solver') field.solvers.push({ ...command, label: name(origin.solver) });
    else {
      const pair = comparisonLabel(name(origin.solver), name(origin.reference)) + (origin.anchor ? ' from Bus ' + origin.anchor : '');
      const measures = field.pairs.get(pair) ?? [];
      measures.push({ ...command, label: errorMeasures[origin.measure].menu });
      field.pairs.set(pair, measures);
    }
  }
  return signalSources.flatMap(label => {
    const fields = groups.get(label);
    return fields ? [{ label, items: [...fields].flatMap(([output, field]) => choices(output, field)) }] : [];
  });
}
