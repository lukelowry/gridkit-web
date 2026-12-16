import { z } from 'zod';
import { config, type LibraryConfig } from './config.ts';
import { libraryPath, owner } from './paths.ts';

const entry = z.strictObject({ path: z.string().refine(libraryPath), size: z.int().nonnegative() });
export type LibraryEntry = z.infer<typeof entry>;

const archives = ({ geography }: LibraryConfig) => new Set(Object.values(geography?.sources ?? {})
  .flatMap(source => 'file' in source ? ['geography/' + source.file] : []));

export const catalogSchema = config.extend({
  files: z.array(entry),
  configError: z.string().optional(),
}).superRefine((catalog, ctx) => {
  const paths = new Set(catalog.files.map(file => file.path));
  const maps = archives(catalog);
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (paths.size !== catalog.files.length) fail('Duplicate library path');
  for (const path of maps) if (!paths.has(path)) fail('Missing ' + path);
  for (const path of paths) {
    const main = owner(path);
    if (main ? !paths.has(main) : !maps.has(path)) fail('Unlisted input ' + path);
  }
});
export type Catalog = z.infer<typeof catalogSchema>;

/** Only complete cases and configured archives belong in the public catalog. */
export function catalogOf(entries: readonly LibraryEntry[], settings: LibraryConfig): Catalog {
  const paths = new Set(entries.map(file => file.path));
  const maps = archives(settings);
  const files = entries.filter(({ path }) => {
    const main = owner(path);
    return main ? paths.has(main) : maps.has(path);
  }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return catalogSchema.parse({ ...settings, files });
}
