import { Playhead, type View } from 'latkit';
import type { TimeRange } from 'solver';
import { tick } from 'svelte';

export const speeds = [0.25, 0.5, 1, 2, 4] as const;

/**
 * A run's one time, which latkit moves every view attached to in the same frame. Following, it shows the newest time every view can
 * draw as soon as there is one, so nothing recorded lies past it. Played along a run still recording, it rests at the end until there
 * is more, and plays on.
 */
export class Clock {
  time = $state(0);
  /** The times that can be shown. */
  range = $state.raw<TimeRange>([0, 0]);
  #live = $state(true);
  #played = $state(false);
  #speed = $state(1);
  #native: Playhead | undefined;
  readonly #views = new Set<View>();
  readonly #life = new AbortController();

  /** `running` says whether the run records more, and `moved` hears each new time. */
  constructor(private readonly running: () => boolean, private readonly moved: () => void) {}

  /** Moves views from here on. Everything but them works before latkit has loaded. */
  start() {
    if (this.#native || this.#life.signal.aborted) return;
    const clock = this.#native = new Playhead({ at: this.time, span: this.range, atEnd: this.running() ? 'wait' : 'stop' });
    clock.on('at', time => this.#show(time));
    clock.on('playing', playing => { this.#played = playing; });
    for (const view of this.#views) view.playhead = clock;
    if (this.#played) clock.play(this.#speed);
  }

  /** Whether each newer time is shown as it is recorded. */
  get following() { return this.#live && this.running(); }
  /** Whether time moves by itself: at the end of a run still recording, it is waiting to. */
  get playing() { return this.following || this.#played; }
  get speed() { return this.#speed; }
  set speed(value: number) {
    if (!Number.isFinite(value) || value <= 0 || value === this.#speed) return;
    this.#speed = value;
    if (this.#played) this.#native?.play(value);
  }

  /** The times recorded so far, asked again once the run has ended. */
  extend(range: TimeRange) {
    if (range[0] !== this.range[0] || range[1] !== this.range[1]) this.range = range;
    const clock = this.#native, running = this.running();
    if (clock) {
      clock.span = range;
      clock.atEnd = running ? 'wait' : 'stop';
      if (!running && clock.playing && clock.at >= range[1]) clock.pause();
    }
    if (this.#live) this.#move(range[1]);
  }

  /** Shows the newest time, and each newer one, until a seek, play or pause. */
  follow() { this.#rest(true); this.#move(this.range[1]); }
  seek(time: number) {
    if (!Number.isFinite(time)) return;
    this.#rest(false);
    this.#move(Math.max(this.range[0], Math.min(this.range[1], time)));
  }
  /** Plays on from the time shown, or from the start at the end. */
  play() {
    if (this.time >= this.range[1]) this.#move(this.range[0]);
    this.#live = false;
    this.#played = true;
    this.#native?.play(this.#speed);
  }
  pause() { this.#rest(false); }
  #rest(live: boolean) {
    this.#live = live;
    this.#played = false;
    this.#native?.pause();
  }
  #move(time: number) {
    if (this.#native) this.#native.at = time;
    this.#show(time);
  }
  #show(time: number) {
    if (time === this.time) return;
    this.time = time;
    this.moved();
  }

  get views(): ReadonlySet<View> { return this.#views; }
  attach(view: View) {
    this.#views.add(view);
    if (this.#native) view.playhead = this.#native;
    return () => { if (this.#views.delete(view)) this.#detach(view); };
  }
  #detach(view: View) {
    if (!this.#native || view.playhead !== this.#native) return;
    try { view.playhead = null; }
    catch (error) {
      // A view and its run end each in their own time.
      if (!(error instanceof Error && 'code' in error && (error.code === 'destroyed' || error.code === 'stopped'))) throw error;
    }
  }
  /** Calls `release` once the views `previous` moved draw from this clock's run, or this clock closes. */
  afterSwap(previous: Clock, release: () => void) {
    const views = [...previous.#views], { signal } = this.#life;
    void (async () => {
      await tick();
      if (!signal.aborted) await Promise.allSettled(views.filter(view => this.#views.has(view)).map(async view => view.done({ signal })));
    })().finally(release);
  }
  close() {
    this.#life.abort();
    this.#rest(false);
    for (const view of this.#views) this.#detach(view);
    this.#views.clear();
    this.#native?.destroy();
    this.#native = undefined;
  }
}
