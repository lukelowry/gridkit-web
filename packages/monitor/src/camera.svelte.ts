import type { Follow } from 'latkit';
import type { Recordable } from 'run';
import type { TimeRange } from 'solver';
import type { MonitorOptions } from './options.js';
import { scaleKey, type Trace } from './trace.js';

/** Where a plot looks. */
export interface Viewport {
  /** The times shown, or the values of a quantity across the plot; null frames what it draws. */
  readonly x: TimeRange | null;
  /** Null fits the values. */
  readonly y: TimeRange | null;
  readonly follow?: Follow | null;
}

/** What a trace and the settings ask of its axes: the limits set, and how the times follow; a quantity across follows none. */
function framing({ x, y, basis }: Trace<Recordable>, { follow, windowSeconds, xRange, yRange }: MonitorOptions, timeline: TimeRange) {
  const across = scaleKey({ quantity: x, basis: 'value' });
  return { x: { across, limits: xRange?.[across] ?? null, ...!x && { times: { follow, windowSeconds } } },
    y: yRange?.[scaleKey({ quantity: y, basis })] ?? (y ? null : timeline) };
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Where one run's plot is told to look. Rows recorded and time passing command nothing, and neither does a gesture. */
export class PlotCamera {
  /** A new one commands the view. */
  commanded = $state.raw<Viewport>();
  #trace: Trace<Recordable> | undefined;
  #framing: ReturnType<typeof framing> | undefined;
  /** Where a gesture last left the view. */
  #left: Viewport | null = null;
  constructor(private readonly run: { readonly timeline: TimeRange; readonly clock: { readonly time: number } }) {}

  /** Where a new view of it opens. */
  get opening(): Viewport { return this.#left ?? this.commanded ?? { x: this.run.timeline, y: null }; }

  /** Frames `trace` where it or its settings changed. What a gesture left of the axis across stays unless that axis changed. */
  frame(trace: Trace<Recordable>, options: MonitorOptions) {
    const next = framing(trace, options, this.run.timeline), last = this.#framing;
    if (trace === this.#trace && same(next, last)) return;
    this.#trace = trace;
    this.#framing = next;
    this.#left = this.#left && same(next.x, last?.x) ? { ...this.#left, y: next.y } : null;
    this.commanded = this.#left ?? this.#whole(next);
  }
  #whole({ x: { limits, times }, y }: ReturnType<typeof framing>): Viewport {
    if (!times) return { x: limits, y };
    const { follow, windowSeconds: width } = times, { timeline, clock: { time } } = this.run, [start] = timeline;
    return { y, x: limits ?? (follow === 'trail' ? [time - width, time] : follow === 'center' ? [time - width / 2, time + width / 2]
      : follow ? [start, start + width] : timeline), ...follow && { follow } };
  }
  /** Remembers where a gesture left the view. */
  leave(viewport: Viewport) { this.#left = viewport; }
  /** Commands the whole of it again. */
  fit() {
    this.#left = null;
    if (this.#framing) this.commanded = this.#whole(this.#framing);
  }
}
