/** Per-run memory and transfer limits, snapshotted when a recording starts. */
export interface ResultPolicy {
  readonly retentionBytes: number;
  readonly packetBytes: number;
  readonly targetTileBytes: number;
  readonly recentTileSets: number;
}

export const defaultResultPolicy: ResultPolicy = {
  retentionBytes: 256 * 1024 * 1024,
  packetBytes: 2 * 1024 * 1024,
  targetTileBytes: 1024 * 1024,
  recentTileSets: 4,
};

export function validateResultPolicy(policy: ResultPolicy) {
  if (Object.values(policy).some(value => !Number.isSafeInteger(value) || value < 1) ||
      policy.packetBytes < 32 || policy.packetBytes > 8 * 1024 * 1024)
    throw new RangeError('Result limits must be positive integers and packets must hold 32 bytes to 8 MiB.');
  return policy;
}
