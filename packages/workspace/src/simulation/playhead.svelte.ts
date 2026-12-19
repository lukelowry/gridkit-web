import { tick } from 'svelte';
import { Playhead as NativePlayhead, type View } from 'latkit';
import type { TimeRange } from 'solver';

export const speeds = [0.25, 0.5, 1, 2, 4] as const;

/**
 * The run's one clock, which latkit moves every view attached to in the same frame. Followed, it shows the newest time recorded
 * as soon as it is recorded, so nothing recorded lies past it. Played along a run still recording, it rests at the end until
 * there is more, and plays on.
 */
export class Playhead {
  time = $state(0);
  /** Whether it plays: at the end of a run still recording, it is waiting to. */
  playing = $state(false);
  #speed = $state(1);
  #native: NativePlayhead | undefined;
  #views = new Set<View>();
  #span: TimeRange = [0, 0];
  #running = true;
  #live = false;
  #life = new AbortController();

  constructor(private moved: (time: number) => void) {}

  /** Called once latkit has loaded. Solver control works before then. */
  initialize() {
    if (this.#native || this.#life.signal.aborted) return;
    const clock = this.#native = new NativePlayhead({ at: this.time, span: this.#span, atEnd: this.#running ? 'wait' : 'stop' });
    clock.on('at', time => this.#show(time));
    clock.on('playing', playing => { this.playing = playing; });
    for (const view of this.#views) view.playhead = clock;
    if (this.playing) clock.play(this.#speed);
  }

  get views(): ReadonlySet<View> { return this.#views; }
  /** Keep old recordings readable until the reused canvases switch sources or this clock closes. */
  afterSwap(previous: Playhead, release: () => unknown) {
    const views = [...previous.#views], { signal } = this.#life;
    const settle = async () => {
      await tick();
      if (signal.aborted) return;
      await Promise.allSettled(views.filter(view => this.#views.has(view)).map(async view => view.done({ signal })));
    };
    void settle().finally(release).catch(cause => console.error('Could not release recording.', cause));
  }
  get speed() { return this.#speed; }
  set speed(value: number) {
    if (!Number.isFinite(value) || value <= 0 || value === this.#speed) return;
    this.#speed = value;
    if (this.playing) this.#native?.play(value);
  }

  attach(view: View) {
    this.#views.add(view);
    if (this.#native) view.playhead = this.#native;
    return () => {
      if (this.#views.delete(view)) this.#detach(view);
    };
  }

  #detach(view: View) {
    if (!this.#native || view.playhead !== this.#native) return;
    try { view.playhead = null; }
    catch (error) {
      // A view and its run can be disposed by independent component lifecycles.
      if (!(error instanceof Error && 'code' in error && (error.code === 'destroyed' || error.code === 'stopped'))) throw error;
    }
  }

  /** The times recorded, and whether the run records more: playing, it waits at their end for more. */
  extent(span: TimeRange, running: boolean) {
    this.#span = span;
    this.#running = running;
    const clock = this.#native;
    if (clock) {
      clock.span = span;
      clock.atEnd = running ? 'wait' : 'stop';
      if (!running && clock.playing && clock.at >= span[1]) clock.pause();
    }
    if (this.#live) this.#newest();
  }
  /** Shows the newest time recorded. */
  #newest() {
    const end = this.#span[1];
    if (this.#native) this.#native.at = end;
    this.#show(end);
  }

  #show(time: number) {
    if (time === this.time) return;
    this.time = time;
    this.moved(time);
  }
  show(time: number) {
    this.#live = false;
    const at = Math.max(this.#span[0], Math.min(this.#span[1], time));
    if (this.#native) this.#native.at = at;
    this.#show(at);
  }
  /** Shows the newest time recorded, and each newer one as it is recorded, until a seek, play, or pause. */
  follow() {
    this.#live = true;
    this.playing = false;
    this.#native?.pause();
    this.#newest();
  }
  play() {
    this.#live = false;
    this.playing = true;
    this.#native?.play(this.#speed);
  }
  pause() {
    this.#live = false;
    this.playing = false;
    this.#native?.pause();
  }
  close() {
    this.#life.abort();
    this.pause();
    for (const view of this.#views) this.#detach(view);
    this.#views.clear();
    this.#native?.destroy();
    this.#native = undefined;
  }
}
