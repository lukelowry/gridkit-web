/** IDA's statistics in GridKit's groups (`integrator`, `nonlinear_solver`, `linear_solver`, `final_state`), each by GridKit's name for it. */
export type IdaStats = Readonly<Record<string, Readonly<Record<string, number | string>>>>;
export interface IdaFlag { readonly code: number; readonly name: string }

export interface IdaSegment {
  readonly segment_index: number;
  readonly start_time: number;
  readonly end_time: number;
  /** The last output time IDA reached: short of `end_time` where it failed. */
  readonly reached_time: number;
  readonly output_steps: number;
  readonly flag: IdaFlag;
  readonly initialization: IdaStats;
  /** The initial conditions that failed, where a retry then found them. */
  readonly failed_initialization?: { readonly flag: IdaFlag; readonly stats: IdaStats };
  readonly stats: IdaStats;
}

/** Every accepted step in the order taken: a column for each number GridKit writes of a step, by its name there, nested ones by their path. */
export type IdaSteps = Readonly<Record<string, Float64Array<ArrayBuffer>>>;

/** GridKit's IDA diagnostics, as it writes them to a solver file's `ida_output_file`, with the segments' steps apart, in columns. */
export interface IdaDiagnostics {
  readonly sundials: { readonly version: string; readonly logging_level: number };
  readonly configuration: Readonly<Record<string, number | string>>;
  readonly completed: boolean;
  readonly elapsed_seconds: number;
  /** Integration alone, across events. */
  readonly summary: IdaStats;
  /** With consistent initial conditions and their retries. */
  readonly including_initialization: IdaStats;
  readonly segments: readonly IdaSegment[];
  readonly steps: IdaSteps;
}

type Step = Readonly<Record<string, unknown>>;
/** Where each number of a step is. GridKit writes every step alike. */
function numbers(value: Step, path: readonly string[] = []): string[][] {
  return Object.entries(value).flatMap(([key, inner]) => typeof inner === 'number' ? [[...path, key]]
    : inner !== null && typeof inner === 'object' ? numbers(inner as Step, [...path, key]) : []);
}

export function readIdaDiagnostics(text: string): IdaDiagnostics {
  const { segment_count: _, segments, ...solve } = JSON.parse(text) as Omit<IdaDiagnostics, 'segments' | 'steps'>
    & { readonly segment_count: number; readonly segments: readonly (IdaSegment & { readonly steps: readonly Step[] })[] };
  const all = segments.flatMap(segment => segment.steps), paths = all.length ? numbers(all[0]!) : [];
  const columns = paths.map(() => new Float64Array(all.length));
  all.forEach((step, row) => paths.forEach((path, column) => {
    let value: unknown = step;
    for (const key of path) value = (value as Step)[key];
    // GridKit writes a number that is not finite as null.
    columns[column]![row] = value as number ?? NaN;
  }));
  return { ...solve, segments: segments.map(({ steps: _, ...segment }) => segment),
    steps: Object.fromEntries(paths.map((path, column) => [path.join('.'), columns[column]!])) };
}
