import { z } from 'zod';

/** Caddy and the R2 Worker list the visible children of one folder. */
export const listingSchema = z.array(z.object({
  name: z.string().regex(/^[^./\\\0][^/\\\0]*\/?$/),
  size: z.int().nonnegative(),
  mod_time: z.string().optional(),
  is_dir: z.boolean(),
}).refine(entry => entry.is_dir === entry.name.endsWith('/'), {
  message: 'Only folder names end in a slash.',
  path: ['name'],
}));

export type ListingEntry = z.infer<typeof listingSchema>[number];
