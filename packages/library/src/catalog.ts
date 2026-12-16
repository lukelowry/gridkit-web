import { z } from 'zod';
import { libraryPath } from './layout.ts';

const entry = z.strictObject({ path: z.string().refine(libraryPath), size: z.int().nonnegative() });
export type LibraryEntry = z.infer<typeof entry>;
export const inventorySchema = z.array(entry).refine(files => new Set(files.map(file => file.path)).size === files.length);
