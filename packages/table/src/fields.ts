import type { Field } from 'preferences';
import { columnWidth } from 'ui';
import * as z from 'zod';

/** What its user chose of one class's table, by column key. What they left alone follows the table. */
const choice = z.strictObject({
  /** The columns in their order, once one was moved. Any other follows them. */
  order: z.array(z.string()).readonly(),
  /** The columns shown or hidden by hand. */
  visible: z.record(z.string(), z.boolean()).readonly(),
  widths: z.record(z.string(), z.number().int().min(columnWidth.min).max(columnWidth.max)),
  /** Sorted by the element's own number or ID, the key is `id`. */
  sort: z.strictObject({ key: z.string(), dir: z.enum(['asc', 'desc']) }).readonly().nullable(),
});
export type TableChoice = z.infer<typeof choice>;
/** Choices by class key, '' for the table of every class. */
export type TableChoices = Readonly<Record<string, TableChoice>>;

const tables: Field<TableChoices> = { schema: z.record(z.string(), choice), initial: {} };
export const tableFields = { tables };
