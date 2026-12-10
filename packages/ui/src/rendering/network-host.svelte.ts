import type { LatkitError, Source } from 'latkit';
import type { CaseDocument } from '@gridkit/library';
import type { Diagnostic } from '../domain/views.js';
import { errorMessage } from '../ui/errors.js';
import { latkit, renderSignal } from '../ui/latkit.js';
import { dataset } from './data.js';
import { spaceOf, tablesOf, type NetworkScene } from './scene.js';
import { CaseView } from './view.js';

/** Results covering the network's right and bottom edges, in CSS pixels. */
export interface Dock { readonly right: number; readonly bottom: number }
export const undocked: Dock = { right: 0, bottom: 0 };

const reasons = (error: unknown): string => error instanceof Error
  ? error.cause === undefined ? error.message : `${error.message}: ${reasons(error.cause)}` : String(error);

export interface NetworkSource {
  document(): CaseDocument;
  scene(): NetworkScene;
  counts(): ReadonlyMap<string, number>;
  extra(): Source[];
  dock(): Dock;
  pitch(): number;
  listen(opened: CaseView): void;
}

/** One lazily opened network view. Hidden canvases retain their camera and draw no frames. */
export class NetworkHost {
  opened = $state.raw<CaseView>();
  /**
   * Whether the view shows its case framed: false from opening until its first fit applies, so the camera it opened with, and
   * the move from it to the fit, are never seen.
   */
  presented = $state(false);
  ready = $state(false);
  fault = $state('');
  diagnostics = $state.raw<readonly Diagnostic[]>([]);
  stopped = $state(false);
  // Dock changes move no content until the user asks to fit around them.
  #fittedDock = $state.raw<Dock>(undocked);
  #starting = false;
  #settling: CaseView | undefined;
  #failed = false;
  #active = false;
  #disposed = false;
  #generation = 0;
  #updating: AbortController | undefined;
  #opening: AbortController | undefined;

  constructor(private source: NetworkSource) {}

  #insets(dock = this.#fittedDock): [number, number, number, number] {
    return [20, dock.right + 12, Math.max(20, dock.bottom + 12), 12];
  }
  applyInsets(pinned: boolean) {
    if (!this.stopped && this.opened) this.opened.view.insets = this.#insets(pinned ? undocked : this.#fittedDock);
  }
  /** Fit case marks, never the geography underneath them. */
  framed() {
    const drawn = tablesOf(this.source.scene());
    return [...this.source.counts()].flatMap(([table, count]) => drawn.has(table) && count ? [[dataset, table] as const] : []);
  }
  /** Frames the case marks; settles once the fit applies, is replaced, or fails. Null where there is nothing to frame. */
  fit(): Promise<void> | null {
    const opened = this.opened, tables = this.framed(), dock = this.source.dock();
    if (!opened || this.stopped || !tables.length) return null;
    if (this.#fittedDock.right !== dock.right || this.#fittedDock.bottom !== dock.bottom) {
      this.#fittedDock = dock;
      opened.view.insets = this.#insets();
    }
    return opened.view.fit({ tables }).then(() => {}, error => {
      if (!this.#disposed && this.opened === opened && this.#active) this.#fail(error);
    });
  }
  #report() {
    const next = this.opened?.issues ?? [];
    if (JSON.stringify(next) !== JSON.stringify(this.diagnostics)) this.diagnostics = next;
  }
  /** Update visual choices and supplemental data; the case dataset stays fixed. */
  async update() {
    const opened = this.opened;
    if (!opened || this.#failed || this.stopped || this.#disposed) return;
    const input = this.source.scene(), before = opened.input;
    this.#updating?.abort();
    const update = this.#updating = new AbortController();
    try {
      opened.bind(this.source.document());
      opened.draw(this.source.extra());
      await opened.show(input, update.signal);
      if (update.signal.aborted) return;
      if (input.camera && JSON.stringify(before?.camera) !== JSON.stringify(input.camera)) opened.view.camera = input.camera;
      else if (before && spaceOf(before.scene) !== spaceOf(input.scene)) this.fit();
      this.fault = '';
    } catch (error) { if (!update.signal.aborted) this.fault = errorMessage(error, 'Rendering is unavailable.'); }
  }
  #fail(error: unknown) {
    this.ready = false;
    if ((error as LatkitError)?.code === 'stopped') {
      this.stopped = true;
      // latkit's own words, which name the internal error it stopped on.
      this.fault = reasons(error);
      return;
    }
    this.#failed = true;
    const waiting = this.opened?.view.waiting.join(', ');
    this.fault = (error as LatkitError)?.code === 'timeout'
      ? `The graphics view did not finish drawing: ${reasons(error)}${waiting ? ` while waiting on ${waiting}` : ''}. Try again, or open Model to inspect the case.`
      : error instanceof Error ? reasons(error) : errorMessage(error, 'Rendering is unavailable.');
  }
  activate(active: boolean) { this.#active = active; }
  /** Reopens the view: latkit downloads again what failed to load, and moves views off a lost device itself. */
  retry(canvas: HTMLCanvasElement | undefined) {
    if (this.stopped || this.#disposed || !canvas) return;
    this.#generation++;
    this.#updating?.abort();
    this.#opening?.abort();
    this.#starting = false;
    this.#settling = undefined;
    this.opened?.destroy();
    this.opened = undefined;
    this.presented = false;
    this.ready = false;
    this.fault = '';
    this.#failed = false;
    this.diagnostics = [];
    if (this.#active) void this.show(canvas);
  }
  async show(canvas: HTMLCanvasElement | undefined) {
    if (this.opened) { this.#settle(); return; }
    if (this.#disposed || this.stopped || this.#starting || !canvas) return;
    this.#starting = true;
    const abort = this.#opening = new AbortController();
    const generation = this.#generation;
    const current = () => !this.#disposed && !this.stopped && generation === this.#generation;
    let opened: CaseView | undefined;
    let document: CaseDocument | undefined;
    try {
      const signal = renderSignal(abort.signal);
      const gpu = await latkit(signal).catch((error: LatkitError) => {
        throw error?.code === 'unsupported'
          ? new Error('This browser has no WebGL2. Turn on hardware acceleration in its settings, or open Model.') : error;
      });
      if (!current()) return;
      document = this.source.document();
      opened = new CaseView(document);
      const pitch = this.source.pitch();
      const input = this.source.scene();
      // Given no camera, latkit draws only the background until the first fit applies; an empty one would draw its default.
      const camera = pitch || input.camera ? { ...pitch ? { pitch } : {}, ...input.camera } : undefined;
      await opened.open(canvas, input, { gpu, ...camera && { camera }, extra: this.source.extra(), signal });
      if (!current()) { opened.destroy(); return; }
      this.#listen(opened);
      this.source.listen(opened);
      opened.view.insets = this.#insets();
      this.opened = opened;
      // A camera the view's settings place is already where it should be; otherwise it shows once its case is framed.
      const placed = !!input.camera && ('zoom' in input.camera || 'center' in input.camera);
      const framing = placed ? null : this.fit();
      if (framing) void framing.then(() => { if (this.opened === opened && !this.#failed && !this.stopped) this.presented = true; });
      else this.presented = true;
      this.fault = '';
      this.#report();
      this.#settle(signal);
    } catch (error) {
      opened?.destroy();
      if (current() && document && document !== this.source.document()) {
        this.#starting = false;
        this.retry(canvas);
      } else if (current()) this.#fail(error);
    } finally {
      if (generation === this.#generation) this.#starting = false;
    }
  }
  #settle(signal = renderSignal(this.#opening?.signal)) {
    const opened = this.opened;
    if (!opened || this.#disposed || this.stopped || this.#failed || this.ready || this.#settling) return;
    this.#settling = opened;
    const current = () => !this.#disposed && this.opened === opened && this.#settling === opened;
    opened.view.done({ signal }).then(() => {
      if (!current()) return;
      this.#settling = undefined;
      if (!this.fault) this.ready = true;
    }, (error: LatkitError) => {
      if (!current()) return;
      this.#settling = undefined;
      // A hidden canvas may time out; showing it starts another wait.
      if (error?.code === 'timeout' && !this.#active) return;
      this.#fail(error);
    });
  }
  #listen(opened: CaseView) {
    opened.view.on('failures', () => { if (this.opened === opened) this.#report(); });
    opened.view.on('error', error => {
      if (!this.#disposed && this.opened === opened) this.#fail(error);
    });
  }
  destroy() {
    this.#disposed = true;
    this.#updating?.abort();
    this.#opening?.abort();
    this.opened?.destroy();
  }
}
