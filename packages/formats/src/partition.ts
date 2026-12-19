import * as z from 'zod';
import type { FileIndex } from './case-file.js';
import { type CompiledFile, bytesSchema, compiled, words } from './messagepack.js';

export interface Partition {
  readonly leaves: readonly { label: string; internal: number; external: number }[];
  /** Same row IDs as the Bus table. The external category follows the leaves. */
  readonly ids: readonly string[];
  readonly group: Int32Array;
  readonly external: ReadonlyMap<string, readonly number[]>;
}

/** The index gconnect writes beside a partition. */
const indexSchema = z.object({
  kind: z.literal('partition'), digest: z.string(), caseDigest: z.string(),
  leaves: z.array(z.object({ label: z.string(), internal: z.number(), external: z.number() })),
  group: bytesSchema,
  external: z.array(z.tuple([z.number(), z.array(z.number())])),
});

export async function readPartition(file: CompiledFile, owner: FileIndex) {
  const { index, data } = await compiled(file, 'partition', indexSchema, owner.digest);
  const ids = owner.keys.buses.ids, group = new Int32Array(words(index.group));
  if (group.length !== ids.length) throw new Error('Invalid partition index.');
  const external = new Map(index.external.map(([i, members]) => [ids[i]!, members]));
  const value = { ids, group, external, leaves: index.leaves } satisfies Partition;
  return { digest: index.digest, size: data.length, value };
}
