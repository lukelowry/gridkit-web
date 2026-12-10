/** How a run's results reach the page, read when it starts. */
export interface ResultPolicy {
  /** The most bytes of samples one read of the run holds. */
  readonly packetBytes: number;
  /** The most bytes of frames each recording keeps in memory before they are on disk: per recording, not per run. */
  readonly pendingBytes: number;
}

export const defaultResultPolicy: ResultPolicy = { packetBytes: 2 * 1024 * 1024, pendingBytes: 256 * 1024 * 1024 };
