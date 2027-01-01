import type { RunSession } from 'run';
import { calls, type SolverOutput } from 'solver';

const moments = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
const counts = new Intl.NumberFormat(), shares = new Intl.NumberFormat(undefined, { style: 'percent' });
const decimals = (digits: number) => new Intl.NumberFormat(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const tenths = decimals(1), hundredths = decimals(2);
/** A share as a percentage, which says none or all only where it is. */
const percent = (share: number) => share > 0 && share < 0.005 ? '<' + shares.format(0.01) : share < 1 && share >= 0.995 ? '>' + shares.format(0.99) : shares.format(share);

/** A time of a run, in seconds. */
const moment = (time: number) => moments.format(time);
/** What happened in an event, and when. */
export const eventText = ({ label, target, time }: RunSession['events'][number]) => `${label} ${target} at ${moment(time)} s`;

/** The rows of a solve's output where IDA starts, has its initial conditions, and ends, as it does at each event. */
interface Segment { readonly start: number; readonly ready: number; readonly end: number }
function segmentsOf({ call }: SolverOutput): Segment[] {
  const rows = Array.from(call!.keys()), starts = rows.filter(row => call![row] === calls.restart);
  return starts.map((start, i) => {
    const end = (starts[i + 1] ?? rows.length) - 1;
    return { start, ready: rows.slice(start, end + 1).findLast(row => call![row] !== calls.solve)!, end };
  });
}

/** A part of a solve. */
export interface Part {
  readonly name: string;
  /** Whether it is of the phase above it. */
  readonly within: boolean;
  readonly count: string; readonly time: string;
  /** How much of the whole it is, from 0 to 1. */
  readonly share: number; readonly percent: string;
}
export interface SolveSummary {
  /** What its times are in. */
  readonly unit: string;
  readonly total: string;
  /** Where its time went: each phase, and within it each of what IDA called, then the rest. */
  readonly timing: readonly Part[];
  /** What became of each step IDA tried. */
  readonly steps: readonly Part[];
  /** The steps and the time from each event to the next, where events part it. */
  readonly intervals: readonly (Part & { /** When it starts, in seconds. */ readonly from: number })[];
  /** How IDA failed, where it did. */
  readonly failure: string;
}
const tried = [['Accepted', 'steps'], ['Error test failures', 'error_test_failures'], ['Step solve failures', 'step_solve_failures']] as const;
const callbacks = [['Residual', 'residual'], ['Jacobian', 'jacobian'], ['Linear setup', 'linear_setup'], ['Linear solve', 'linear_solve']] as const;
/** SUNDIALS's names for the flags IDA fails with, from -1 down. */
const flags = ['TOO_MUCH_WORK', 'TOO_MUCH_ACC', 'ERR_FAIL', 'CONV_FAIL', 'LINIT_FAIL', 'LSETUP_FAIL', 'LSOLVE_FAIL', 'RES_FAIL', 'REP_RES_ERR', 'RTFUNC_FAIL',
  'CONSTR_FAIL', 'FIRST_RES_FAIL', 'LINESEARCH_FAIL', 'NO_RECOVERY', 'NLS_INIT_FAIL', 'NLS_SETUP_FAIL', 'NLS_FAIL'];

/** `duration` is how long it was asked to run, which its last step can pass. */
export function solveSummary(solve: SolverOutput, duration: number): SolveSummary {
  const t = solve.t!, wall = solve.wall_seconds!, last = t.length - 1, end = Math.min(t[last]!, duration), total = wall[last]!;
  // All of one solve in one unit, so its times compare at a glance.
  const [unit, scale, digits] = total < 10 ? ['ms', 1000, tenths] as const : ['s', 1, hundredths] as const, read = (seconds: number) => digits.format(seconds * scale);
  const part = (name: string, count: string, time: string, value: number, whole: number, within = false): Part => {
    const share = whole && value / whole;
    return { name, within, count, time, share, percent: percent(share) };
  };
  const timed = (name: string, seconds: number, count?: number, within = false) => part(name, count === undefined ? '' : counts.format(count), read(seconds), seconds, total, within);

  const segments = segmentsOf(solve);
  const phase = (name: string, from: keyof Segment, to: keyof Segment) => {
    // GridKit's columns add up over the solve, so a phase's own is what it added in each segment.
    const added = (column: string) => segments.reduce((sum, segment) => sum + solve[column]![segment[to]]! - solve[column]![segment[from]]!, 0);
    const seconds = added('wall_seconds'), called = callbacks.map(([name, key]) => ({ name, seconds: added(key + '_seconds'), calls: added(key + '_calls') }));
    // To the nanosecond, and at least none: timers as coarse as a browser's can hold more between them than the phase.
    const rest = Math.max(0, Math.round(called.reduce((rest, { seconds }) => rest - seconds, seconds) * 1e9) / 1e9);
    return [timed(name, seconds), ...called.map(({ name, seconds, calls }) => timed(name, seconds, calls, true)), timed('Other', rest, undefined, true)];
  };
  const events = segments.slice(1).reduce((sum, { start }) => sum + wall[start]! - wall[start - 1]!, 0);

  const counted = tried.map(([name, column]) => ({ name, count: solve[column]![last]! })), attempts = counted.reduce((sum, { count }) => sum + count, 0);

  // Events at one time part it once, and those where it starts or ends not at all.
  const starts = segments.map(({ start }) => start).filter((start, i, all) => !i || t[start]! > t[all[i - 1]!]! && t[start]! < end);
  const intervals = starts.map((start, i) => {
    const next = starts[i + 1], from = t[start]!;
    // What GridKit took to get to an interval's start from the last is its own too.
    const added = (column: string) => solve[column]![next === undefined ? last : next - 1]! - (start ? solve[column]![start - 1]! : 0);
    return { from, ...timed(`${moment(from)}–${moment(next === undefined ? end : t[next]!)}`, added('wall_seconds'), added('steps')) };
  });

  // A flag is negative where IDA failed, which ends the solve.
  const code = solve.flag![last]!;
  return { unit, total: read(total), failure: code < 0 ? flags[-1 - code] ? 'IDA_' + flags[-1 - code] : String(code) : '',
    timing: [...phase('Initialization', 'start', 'ready'), ...phase('Integration', 'ready', 'end'), ...segments.length > 1 ? [timed('Events', events)] : []],
    steps: counted.map(({ name, count }) => part(name, counts.format(count), '', count, attempts)),
    intervals: intervals.length > 1 ? intervals : [] };
}
