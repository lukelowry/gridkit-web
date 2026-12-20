/** Match event times to recorded samples at floating-point precision, never at the study's output interval. */
export function sameTime(a: number, b: number) {
  return a === b || Number.isFinite(a) && Number.isFinite(b) &&
    Math.abs(a - b) <= 32 * Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
}

export function eventTimes(times: readonly number[]) {
  if (!times.every(Number.isFinite)) throw new Error('Invalid event time.');
  const unique: number[] = [];
  for (const t of [...times].sort((a, b) => a - b))
    if (!unique.length || !sameTime(unique.at(-1)!, t)) unique.push(t);
  return unique;
}

export interface Instant {
  readonly time: number;
  /** Number of switches strictly before this instant. */
  readonly segment: number;
  readonly event: boolean;
}

/** A forward-only cursor over the study's ordered, distinct switching times. */
export function clock(events: readonly number[]) {
  let segment = 0;
  return (time: number): Instant => {
    if (!Number.isFinite(time)) throw new Error('Invalid solver time.');
    while (segment < events.length && events[segment]! < time && !sameTime(events[segment]!, time)) segment++;
    const event = segment < events.length && sameTime(events[segment]!, time);
    return { time: event ? events[segment]! : time, event, segment };
  };
}

/** An event row on its own does not tell us which side was recorded. */
export function continuous(left: Instant, right: Instant, leftPaired: boolean, rightPaired: boolean) {
  return left.time < right.time && (!left.event || leftPaired) && (!right.event || rightPaired) &&
    left.segment + Number(left.event) === right.segment;
}
