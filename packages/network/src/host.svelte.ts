import type { OpenCase } from 'case';
import { equal } from 'formats';
import { View, type LatkitError, type Scene, type Source } from 'latkit';
import { latkit, renderSignal } from 'renderer';
import { errorMessage } from 'ui';
import { NetworkData } from './data.js';
import { undocked, type Dock } from './dock.js';
import type { Drawing } from './drawing.js';
import { marks } from './marks.js';

/** What a view shows. Each function answers what holds now. */
interface HostInput {
  readonly opened: OpenCase;
  drawing(): Drawing;
  /** The datasets drawn besides the case's. */
  sources(): readonly Source[];
  dock(): Dock;
}

const reasons = (error: unknown): string => error instanceof Error
  ? error.cause === undefined ? error.message : `${error.message}: ${reasons(error.cause)}` : errorMessage(error, 'Rendering is unavailable.');
const codeOf = (error: unknown) => (error as Partial<LatkitError> | null)?.code;
const same = (a: readonly Source[], b: readonly Source[]) => a.length === b.length && a.every((source, i) => source === b[i]);

/** The one view of an open case: opened on its canvas, and drawn again as its drawing changes. */
export class NetworkHost {
  view = $state.raw<View>();
  /** Whether it shows: from its first complete frame, so that a case appears framed and whole, over its map. */
  presented = $state(false);
  /** Why it cannot draw. */
  fault = $state('');
  /** Whether only a new page draws again. */
  stopped = $state(false);
  /** What latkit draws as if unset, a line each. */
  issues = $state('');
  /** The drawings asked for last, given to the view last, and last drawn whole. */
  #asked: Drawing | undefined;
  #shown: Drawing | undefined;
  #drawn = $state.raw<Drawing>();
  #opening: AbortController | undefined;
  /** Ends what has yet to be drawn. */
  #work: AbortController | undefined;
  /** Whether the view can do no more until it is opened again. */
  #failed = false;
  /** The dock the last fit leaves room for, and the camera it left once it has applied. */
  #fitted: { readonly dock: Dock; readonly camera?: string } = { dock: undocked };
  /** Made once latkit has loaded, and kept as the view is opened again. */
  #data: NetworkData | undefined;

  constructor(private readonly input: HostInput) {}

  readonly ready = $derived(this.presented && !this.fault);
  /** Whether a frame has drawn all of what is asked for now. */
  get drawn() { return this.ready && this.#drawn === this.input.drawing(); }

  /** Opens the view on `canvas`. */
  async show(canvas: HTMLCanvasElement) {
    const { signal: life } = this.#opening = new AbortController(), signal = renderSignal(life), { input } = this;
    this.#failed = false;
    this.fault = '';
    try {
      const gpu = await latkit(signal).catch((error: unknown) => {
        throw codeOf(error) === 'unsupported' ? new Error('WebGL2 unavailable. Enable hardware acceleration or open Model.') : error;
      });
      life.throwIfAborted();
      const drawing = input.drawing(), { camera } = drawing, data = this.#data ??= new NetworkData(input.opened);
      await data.install(drawing, signal);
      const view = await View.create(canvas, this.#scene(drawing), {
        gpu, signal, sources: this.#sources(data),
        // Given no camera, latkit draws only the background until the first fit applies. An empty one would draw its default.
        ...camera && { camera },
        // A dense network spends most of a zoom's frame filling pixels. Latkit goes back to the display's ratio at rest.
        interactivePixelRatio: input.opened.document.count(marks.buses.target) >= 10_000 ? 1 : 1.5,
      });
      if (life.aborted) { view.destroy(); return; }
      view.insets = [20, 12, 20, 12];
      view.on('failures', () => this.#report(view));
      view.on('error', error => this.#fail(error));
      this.#opening = undefined;
      this.#asked = this.#shown = drawing;
      this.view = view;
      // A camera the site places is where it should be.
      if (!camera || !('zoom' in camera || 'center' in camera)) this.fit();
      this.#report(view);
      this.#settle(view);
    } catch (error) { if (!life.aborted) { this.#opening = undefined; this.#fail(error); } }
  }

  /** Draws what is asked for now, once what it reads is there. What the view draws stays until then. */
  async update() {
    const { view } = this, next = this.input.drawing(), data = this.#data;
    if (!view || !data || this.#failed) return;
    const sources = this.#sources(data), moved = !same(sources, view.sources);
    if (!moved && next === this.#asked) return;
    const load = next !== this.#asked || next !== this.#shown;
    this.#asked = next;
    this.#drawn = undefined;
    this.#work?.abort();
    const { signal } = this.#work = new AbortController();
    try {
      if (moved) view.sources = sources;
      if (load) {
        await data.install(next, signal);
        signal.throwIfAborted();
        view.scene = this.#scene(next);
        this.#place(view, this.#shown!, next);
        this.#shown = next;
        this.#report(view);
      }
      this.fault = '';
      this.#settle(view);
    } catch (error) {
      if (signal.aborted) return;
      this.#work = undefined;
      this.fault = errorMessage(error, 'Rendering is unavailable.');
    }
  }
  /** Turns the camera as the next drawing holds it. Where the user moved it to stays, but in another space, which it is fitted to again. */
  #place(view: View, before: Drawing, { camera, space }: Drawing) {
    const { pitch = 0, ...at } = camera ?? {}, { pitch: tilt = 0, ...from } = before.camera ?? {}, moved = before.space !== space;
    if (camera && !equal(from, at)) view.camera = camera;
    else {
      if (moved || pitch !== tilt) view.camera = { pitch };
      if (moved) this.fit();
    }
  }
  /** Waits for a frame that draws all the view was given. */
  #settle(view: View) {
    this.#work?.abort();
    const { signal } = this.#work = new AbortController();
    view.done({ signal: renderSignal(signal) }).then(() => {
      if (signal.aborted) return;
      this.#work = undefined;
      const { presented } = this;
      this.presented = true;
      if (!presented) view.scene = this.#scene(this.#shown!);
      this.#drawn = this.#shown;
    }, (error: unknown) => {
      if (signal.aborted) return;
      this.#work = undefined;
      this.#fail(error);
    });
  }
  /** Nothing eases in a view no one has seen: it opens as it will show. */
  #scene({ scene }: Drawing): Scene { return this.presented ? scene : { ...scene, ease: 0 }; }
  #sources(data: NetworkData) { return [...data.sources, ...this.input.sources()]; }
  #report(view: View) {
    this.issues = this.#shown?.failures(view.failures).map(({ path, message }) => path + ': ' + message).join('\n') ?? '';
  }

  /** Frames the case, never the map under it. */
  fit() {
    const { view, input } = this, { tables } = input.drawing(), dock = input.dock();
    if (!view || this.#failed || !tables.length) return;
    this.#fitted = { dock };
    view.fit({ tables: [...tables] }).then(camera => {
      if (!camera || this.view !== view) return;
      this.#fitted = { dock, camera: JSON.stringify(camera) };
      this.layout();
    }, (error: unknown) => { if (this.view === view) this.#fail(error); });
  }
  /** Frames the case again beside a dock that moved, unless its user moved the camera since. One still moving waits for the fit before it. */
  layout() {
    const { view, input } = this;
    if (view && !equal(this.#fitted.dock, input.dock()) && this.#fitted.camera === JSON.stringify(view.camera)) this.fit();
  }

  #fail(error: unknown) {
    this.#work?.abort();
    this.#work = undefined;
    this.#failed = true;
    if (codeOf(error) === 'stopped') this.stopped = true;
    const waiting = this.view?.waiting.join(', ');
    this.fault = codeOf(error) === 'timeout' ? `${reasons(error)}${waiting ? ` (${waiting})` : ''}. Open Model to inspect the case.` : reasons(error);
  }
  /** Opens the view anew. latkit asks again for what it could not load, and moves views off a lost device itself. */
  retry(canvas: HTMLCanvasElement) {
    this.#close();
    this.presented = false;
    this.issues = '';
    void this.show(canvas);
  }
  #close() {
    this.#opening?.abort();
    this.#work?.abort();
    this.#opening = this.#work = undefined;
    this.view?.destroy();
    this.view = this.#asked = this.#shown = this.#drawn = undefined;
    this.#fitted = { dock: undocked };
  }
  destroy() {
    this.#close();
    this.#data?.destroy();
  }
}
