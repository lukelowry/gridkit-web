import { z } from 'zod';
import { config, type LibraryConfig } from './config.ts';
import { libraryPath, owner } from './paths.ts';

const entry = z.strictObject({ path: z.string().refine(libraryPath), size: z.int().nonnegative() });
export type LibraryEntry = z.infer<typeof entry>;

const mapFiles = ({ geography }: LibraryConfig) => new Set(Object.values(geography?.sources ?? {})
  .flatMap(source => 'file' in source ? ['geography/' + source.file] : []));

export const inventorySchema = config.extend({
  files: z.array(entry),
  configError: z.string().optional(),
}).superRefine((inventory, ctx) => {
  const paths = new Set(inventory.files.map(file => file.path));
  const maps = mapFiles(inventory);
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (paths.size !== inventory.files.length) fail('Duplicate library path');
  for (const path of maps) if (!paths.has(path)) fail('Missing ' + path);
  for (const path of paths) {
    const main = owner(path);
    if (main ? !paths.has(main) : !maps.has(path)) fail('Unlisted input ' + path);
  }
});
export type Inventory = z.infer<typeof inventorySchema>;

/** Only complete cases and configured maps belong in the public inventory. */
export function inventoryOf(entries: readonly LibraryEntry[], settings: LibraryConfig): Inventory {
  const paths = new Set(entries.map(file => file.path));
  const maps = mapFiles(settings);
  const files = entries.filter(({ path }) => {
    const main = owner(path);
    return main ? paths.has(main) : maps.has(path);
  }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return inventorySchema.parse({ ...settings, files });
}
