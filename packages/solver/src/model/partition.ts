export interface Partition {
  readonly leaves: readonly { label: string; internal: number; external: number }[];
  /** Same row IDs as the Bus table. The external category follows the leaves. */
  readonly ids: string[];
  readonly group: Int32Array;
  readonly external: ReadonlyMap<string, readonly number[]>;
}
