/** How a run's results reach the page, read when it starts. */
export interface ResultPolicy {
  /** The most bytes of samples one read of the run holds. */
  readonly packetBytes: number;
  /** Maximum pending tile data for the recording. */
  readonly pendingBytes: number;
}

export const defaultResultPolicy: ResultPolicy = { packetBytes: 8 * 1024 * 1024, pendingBytes: 256 * 1024 * 1024 };
