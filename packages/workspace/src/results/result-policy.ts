/** How a run's results reach the page, read when it starts. */
export interface ResultPolicy {
  /** The most bytes of samples one read of the run holds. */
  readonly packetBytes: number;
  /** The study's pending frame budget, shared among solver and comparison recordings. */
  readonly pendingBytes: number;
}

export const defaultResultPolicy: ResultPolicy = { packetBytes: 2 * 1024 * 1024, pendingBytes: 256 * 1024 * 1024 };
