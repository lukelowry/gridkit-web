/** What a callback took: its calls, and their wall seconds together. */
export interface Timed { readonly calls: number; readonly seconds: number }

/** A phase's wall seconds, and IDA's callbacks within them. They can overlap: a dense setup calls the residual. */
export interface TimedPhase {
  readonly seconds: number;
  readonly residual: Timed;
  readonly jacobian: Timed;
  readonly linear_setup: Timed;
  readonly linear_solve: Timed;
}

/** The work from one event to the next: consistent initial conditions, integration, then the event that ends it. */
export interface TimedSegment {
  readonly initialization: TimedPhase;
  readonly integration: TimedPhase;
  readonly event_seconds: number;
  readonly steps: number;
  readonly error_test_failures: number;
  readonly nonlinear_iterations: number;
}

/** GridKit's timing summary: the record it logs after a run whose solver file sets `timing`. */
export interface Timing {
  /** False where the solve failed: its last segment is partial, and that segment's `target_time` was not reached. */
  readonly completed: boolean;
  readonly elapsed_seconds: number;
  readonly rel_tol: number;
  readonly abs_tol: number;
  readonly dt_fixed: number;
  readonly dt_monitor: number;
  /** Whether IDA's steps were traced too, which these times then include. */
  readonly ida_trace: boolean;
  /** Every segment together. */
  readonly summary: TimedSegment;
  readonly segments: readonly (TimedSegment & { readonly start_time: number; readonly target_time: number })[];
}
