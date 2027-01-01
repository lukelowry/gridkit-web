import { z } from 'zod';

const name = z.string().min(1);
const named = { name, description: z.string() };
const port = z.strictObject(named).readonly();
// GridKit writes `-` where a quantity has no unit.
const units = z.string().transform(written => written === '-' ? '' : written);
const field = z.strictObject({ ...named, units }).readonly();
const parameter = z.strictObject({ ...named, units, symbol: z.string() }).readonly();
const unique = (names: readonly string[]) => new Set(names).size === names.length;

const model = z.strictObject({
  class: name, description: z.string(),
  parameters: z.array(parameter).readonly(),
  buses: z.array(port).readonly(), inputs: z.array(port).readonly(), outputs: z.array(port).readonly(),
  monitors: z.array(field).readonly(), initial_values: z.array(field).readonly(),
}).refine(row => [row.parameters, row.monitors, row.initial_values, [...row.buses, ...row.inputs, ...row.outputs]]
  .every(group => unique(group.map(item => item.name))), 'Duplicate name in a solver model.').readonly();

export type Model = z.infer<typeof model>;
export const modelsSchema = z.array(model).min(1).refine(rows => unique(rows.map(row => row.class)), 'Duplicate model class.').readonly();

/** Device metadata for case inspection and recording selection. */
export class Models implements Iterable<Model> {
  static readonly empty = new Models([]);
  readonly #byClass: Map<string, Model>;
  constructor(rows: readonly Model[]) { this.#byClass = new Map(rows.map(row => [row.class, row])); }
  get(name: string) { return this.#byClass.get(name); }
  [Symbol.iterator]() { return this.#byClass.values(); }
}
