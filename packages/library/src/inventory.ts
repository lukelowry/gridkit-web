import { z } from 'zod';
import { libraryConfigSchema, type LibraryConfig } from './config.ts';
import { libraryPath, owner } from './paths.ts';

const entry = z.strictObject({ path: z.string().refine(libraryPath), size: z.int().nonnegative() });
export type LibraryEntry = z.infer<typeof entry>;

export const inventorySchema = libraryConfigSchema.extend({
  files: z.array(entry),
  configError: z.string().optional(),
}).superRefine((inventory, ctx) => {
  const paths = new Set(inventory.files.map(file => file.path));
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (paths.size !== inventory.files.length) fail('Duplicate library path');
  for (const path of paths) if (!paths.has(owner(path)!)) fail('Unlisted input ' + path);
});
export type Inventory = z.infer<typeof inventorySchema>;

/** Only complete cases belong in the public inventory. */
export function inventoryOf(entries: readonly LibraryEntry[], settings: LibraryConfig): Inventory {
  const paths = new Set(entries.map(file => file.path));
  const files = entries.filter(({ path }) => {
    const main = owner(path);
    return main !== undefined && paths.has(main);
  }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return inventorySchema.parse({ ...settings, files });
}
