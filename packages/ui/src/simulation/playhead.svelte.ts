import { Playhead as NativePlayhead, type View } from 'latkit';
import type { TimeRange } from '@gridkit/solver';

export const speeds = [0.25, 0.5, 1, 2, 4] as const;

/** The run owns one clock. LatKit drives all attached views in the same frame. */
export class Playhead {
  time = $state(0);
  playing = $state(false);
  #speed = $state(1);
  #native: NativePlayhead | undefined;
  #off: (() => void) | undefined;
  #views = new Set<View>();
  #span: TimeRange = [0, 0];
  #live = false;
  #running = true;
  #hidden = false;
  #closed = false;

  constructor(private moved: (time: number) => void) {}

  /** Called after the renderer's WASM has loaded. Solver control works before then. */
  initialize() {
    if (this.#native || this.#closed) return;
    const clock = this.#native = new NativePlayhead({ at: this.time, span: this.#span });
    const moved = clock.on('at', time => this.#show(time));
    // Playback that stops at the end of a run still recording goes on as the run records more.
    const stopped = clock.on('playing', playing => { if (!playing && !this.#running) this.playing = false; });
    this.#off = () => { moved(); stopped(); };
    for (const view of this.#views) view.playhead = clock;
    if (this.#live) clock.live = true;
    else if (this.playing) clock.play(this.speed);
  }

  get views(): ReadonlySet<View> { return this.#views; }
  get speed() { return this.#speed; }
  set speed(value: number) {
    if (!Number.isFinite(value) || value <= 0 || value === this.#speed) return;
    this.#speed = value;
    if (this.playing && !this.#live) this.#native?.play(value);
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

  visible(visible: boolean, following: boolean) {
    this.#hidden = !visible;
    if (!visible) this.pause();
    else if (following) this.follow();
  }

  /** Extending a live span lets LatKit interpolate arrivals. At completion show the last committed row. */
  extent(span: TimeRange, running: boolean, following: boolean) {
    this.#running = running;
    const clock = this.#native;
    if (this.#span[0] !== span[0] || this.#span[1] !== span[1]) {
      this.#span = span;
      if (clock) clock.span = span;
    }
    if (following) {
      if (running) {
        if (!this.#hidden && (!this.#live || !clock)) this.follow();
      } else {
        this.pause();
        this.show(span[1]);
      }
    } else if (this.playing && clock && !clock.playing) {
      if (this.time < span[1]) clock.play(this.speed);
      else if (!running) this.pause();
    }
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
  follow() {
    this.playing = false;
    this.#live = true;
    if (this.#native) this.#native.live = true;
    else this.#show(this.#span[1]);
  }
  play() {
    this.#live = false;
    this.playing = true;
    this.#native?.play(this.speed);
  }
  pause() {
    this.#live = false;
    this.playing = false;
    this.#native?.pause();
  }
  close() {
    this.#closed = true;
    this.pause();
    this.#off?.();
    for (const view of this.#views) this.#detach(view);
    this.#views.clear();
    this.#native?.destroy();
    this.#native = undefined;
  }
}
