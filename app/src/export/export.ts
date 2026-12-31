import { Shot, View, type Camera, type ImageFormat, type Rect, type Scene, type TableInput } from 'latkit';
import type { Dock } from 'network';
import { renderSignal } from 'renderer';
import type { Clock } from 'run';

/** The canvases shown when Export opens. Page controls are omitted from the file. */
export interface ExportRequest {
  readonly view: View;
  readonly canvas: readonly [width: number, height: number];
  readonly tables?: readonly TableInput[] | undefined;
  readonly at?: number;
  /** The time of the run shown. */
  readonly clock?: Pick<Clock, 'time' | 'range' | 'speed'> | undefined;
  readonly plot?: { readonly views: readonly View[]; readonly dock: Dock; readonly time: 'x' | 'y' | null } | undefined;
}

export interface PictureSize { readonly layout: readonly [width: number, height: number]; readonly ratio: number }
export type NetworkCamera = Pick<Extract<Camera, { zoom: number }>, 'center' | 'zoom'>;
export interface Placement {
  /** Displacement in fractions of the visible network, independent of preview resolution. */
  readonly x: number;
  readonly y: number;
  readonly camera: NetworkCamera;
}
export interface Drawing {
  readonly placement?: Placement | undefined;
  readonly share?: number | undefined;
  readonly size: PictureSize;
  readonly framing: 'shown' | 'fit';
  readonly text: number;
}
/** A video preview and the corresponding recorded frame use the same time, turn, and plot bounds. */
export interface ExportFrame { readonly at: number; readonly turn: number; readonly span: readonly [number, number] }
export const pixelsOf = ({ layout, ratio }: PictureSize) => [Math.max(1, Math.round(layout[0] * ratio)), Math.max(1, Math.round(layout[1] * ratio))] as const;
/** The encoder's alignment applies to custom inputs, the preview and the written video alike. */
export const videoAlignment = { width: 4, height: 2 };
export function videoSize(size: PictureSize): PictureSize {
  const [width, height] = pixelsOf(size);
  const align = (pixels: number, step: number) => Math.max(step, pixels - pixels % step) / size.ratio;
  return { layout: [align(width, videoAlignment.width), align(height, videoAlignment.height)], ratio: size.ratio };
}
export function layoutOf({ canvas, plot }: ExportRequest): PictureSize['layout'] {
  return plot ? [canvas[0] + plot.dock.right, canvas[1] + plot.dock.bottom] : canvas;
}
export function heightFor(request: ExportRequest, width: number) {
  const [w, h] = layoutOf(request);
  return width * h / w;
}

/** One composition for images, video previews, and video. Preserve the dock side and its share. */
export function composition(request: ExportRequest, drawing: Drawing) {
  const [width, height] = pixelsOf(drawing.size), [sourceWidth, sourceHeight] = layoutOf(request);
  const scale = drawing.framing === 'shown' ? Math.min(width / sourceWidth, height / sourceHeight) : drawing.size.ratio;
  const shown = drawing.framing === 'shown';
  const w = shown ? sourceWidth * scale / width : 1, h = shown ? sourceHeight * scale / height : 1;
  const x = (1 - w) / 2, y = (1 - h) / 2;
  let main: Rect = [x, y, w, h];
  const dock = request.plot?.dock;
  let plot: Rect | undefined;
  if (dock?.right) {
    const share = drawing.share ?? Math.min(.95, dock.right / sourceWidth);
    plot = [x + w * (1 - share), y, w * share, h];
    main = [x, y, w * (1 - share), h];
  } else if (dock?.bottom) {
    const share = drawing.share ?? Math.min(.95, dock.bottom / sourceHeight);
    plot = [x, y + h * (1 - share), w, h * share];
    main = [x, y, w, h * (1 - share)];
  }
  return { scale, main, plot };
}

function positionNetwork(view: View, drawing: Drawing, layout: ReturnType<typeof composition>) {
  const { placement } = drawing;
  if (!placement) return;
  const [width, height] = pixelsOf(drawing.size);
  const [, , w, h] = layout.main;
  const [top, right, bottom, left] = view.insets;
  const dx = placement.x * w * width / layout.scale;
  const dy = placement.y * h * height / layout.scale;
  // Translating opposite insets equally preserves the projection and orbit pivot.
  view.insets = [top + dy, right - dx, bottom - dy, left + dx];
  view.camera = placement.camera;
}

// Preview, Copy and Save can overlap. Serialize access to the live view and restore it before the next job starts.
const pending = new WeakMap<View, Promise<void>>();
function queued<T>(view: View, signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
  const task = (pending.get(view) ?? Promise.resolve()).then(() => { signal?.throwIfAborted(); return work(); });
  const settled = task.then(() => {}, () => {});
  pending.set(view, settled);
  void settled.then(() => { if (pending.get(view) === settled) pending.delete(view); });
  return task;
}
function pictureScene(scene: Scene, text: number): Scene {
  const theme = typeof scene.theme === 'object' ? scene.theme : undefined, size = theme?.text?.size;
  const marks = scene.marks?.map(mark => {
    const label = mark.label;
    if (text === 1 || !label || typeof label !== 'object' || !('text' in label) || label.size == null) return mark;
    const size = typeof label.size === 'number' ? label.size * text : { units: label.size.units * text };
    return { ...mark, label: { ...label, size } };
  });
  return { ...scene, ...marks && { marks }, ease: 0, controls: { hover: false, motion: 'full' },
    ...theme && { theme: { ...theme, ...size !== undefined && { text: { ...theme.text, size: size * text } } } } };
}

/** Borrow the drawn network for As shown: this retains its actual layout, camera, insets, and selection.
 * Fit all owns a separate view. A plot has no graph layout and is cloned. */
async function pictureViews(request: ExportRequest, drawing: Drawing, frame: ExportFrame | undefined, signal?: AbortSignal) {
  const opening = renderSignal(signal);
  const live = request.view, owned: View[] = [];
  const original = { scene: live.scene, camera: live.camera, insets: live.insets, orbit: live.orbit, at: live.at, playhead: live.playhead };
  const at = frame?.at ?? request.at ?? original.at;
  const layout = composition(request, drawing);
  let borrowed = false;
  const close = () => {
    for (const view of owned) view.destroy();
    if (borrowed) {
      live.scene = original.scene; live.camera = original.camera; live.insets = original.insets; live.orbit = original.orbit;
      if (original.playhead) live.playhead = original.playhead;
      else live.at = original.at;
    }
  };
  try {
    const scene = pictureScene(original.scene, drawing.text), fit = drawing.framing === 'fit' && !!request.tables?.length;
    let main: View;
    if (fit) {
      const camera = original.camera;
      opening.throwIfAborted();
      main = await View.create(null, scene, { gpu: live.gpu, sources: live.sources,
        ...'zoom' in camera && { camera: { pitch: camera.pitch, bearing: camera.bearing } }, signal: opening });
      owned.push(main);
      opening.throwIfAborted();
      main.selection = live.selection;
      if (!drawing.placement) void main.fit({ tables: [...request.tables!] });
    } else {
      main = live; borrowed = true;
      if (original.playhead) main.playhead = null;
      main.scene = scene; main.orbit = 0;
    }
    positionNetwork(main, drawing, layout);
    main.at = at;
    const camera = main.camera;
    if (frame?.turn && 'bearing' in camera) main.camera = { bearing: camera.bearing + frame.turn };
    const placed: { view: View; region: Rect }[] = [{ view: main, region: layout.main }];
    if (request.plot && layout.plot) {
      const [x, y, width, height] = layout.plot;
      const step = height / request.plot.views.length;
      for (const [i, source] of request.plot.views.entries()) {
        // A parametric plot can have time on Y or neither axis. Never apply seconds to a signal's range.
        let camera: Camera = source.camera;
        if (drawing.framing === 'fit' && frame && 'x' in camera) {
          if (request.plot.time === 'x') camera = { x: [...frame.span], y: null };
          if (request.plot.time === 'y') camera = { x: camera.x, y: [...frame.span] };
        }
        opening.throwIfAborted();
        const traces = await View.create(null, pictureScene(source.scene, drawing.text), { gpu: source.gpu, sources: source.sources, camera, signal: opening });
        owned.push(traces); opening.throwIfAborted();
        traces.at = main.at; traces.selection = source.selection;
        placed.push({ view: traces, region: [x, y + i * step, width, step] });
      }
    }
    return { main, placed, scale: layout.scale, close, seek(time: number) { for (const { view } of placed) view.at = time; } };
  } catch (cause) { close(); throw cause; }
}

export function picture(request: ExportRequest, { format, transparent = false, quality, signal, frame, oncamera, ...drawing }: Drawing & {
  format: ImageFormat; transparent?: boolean; quality?: number; signal?: AbortSignal; frame?: ExportFrame | undefined;
  oncamera?: (camera: NetworkCamera) => void;
}): Promise<Blob> {
  return queued(request.view, signal, async () => {
    const made = await pictureViews(request, drawing, frame, signal), wait = signal ? { signal } : {};
    try {
      const image = await new Shot(pixelsOf(drawing.size), { scale: made.scale, capture: 'now', transparent: transparent && format !== 'jpeg', views: made.placed }).image(wait);
      try {
        const camera = made.main.camera;
        if ('zoom' in camera) oncamera?.({ center: camera.center, zoom: camera.zoom });
        const bytes = await image.encode(format, { ...quality === undefined ? {} : { quality }, ...wait });
        signal?.throwIfAborted();
        return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/' + format });
      } finally { image.destroy(); }
    } finally { made.close(); }
  });
}

/** Count frame starts in [from, to). Allow for rounding both endpoints before subtracting them. */
export function videoFrames(from: number, to: number, speed: number, fps: number) {
  const rate = fps / speed;
  const frames = (to - from) * rate;
  const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(from), Math.abs(to), to - from) * rate;
  const nearest = Math.round(frames);
  return Math.max(1, Math.abs(frames - nearest) <= tolerance ? nearest : Math.ceil(frames));
}

export function video(request: ExportRequest, output: WritableStream<Uint8Array>,
  { fps, from, to, speed, orbit = 0, bitrate, signal, progress, ...drawing }: Drawing & {
    fps: number; from: number; to: number; speed: number; orbit?: number; bitrate?: number; signal?: AbortSignal; progress?: (done: number) => void;
  }): Promise<void> {
  return queued(request.view, signal, async () => {
    if (!(to > from) || !(speed > 0)) throw new RangeError('End must be after start and speed must be above zero.');
    const options = { ...drawing, size: videoSize(drawing.size) };
    const made = await pictureViews(request, options, { at: from, turn: 0, span: [from, to] }, signal);
    try {
      const camera = made.main.camera, total = videoFrames(from, to, speed, fps);
      const recording = new Shot(pixelsOf(options.size), { scale: made.scale, views: made.placed })
        .video({ fps, output, ...bitrate === undefined ? {} : { bitrate }, ...signal && { signal } });
      await recording.record(time => {
        if (recording.frames >= total) return false;
        made.seek(from + time * speed);
        if (orbit && 'bearing' in camera) made.main.camera = { bearing: camera.bearing + orbit * time };
        return true;
      }, progress && (({ frames }) => progress(frames / total)));
    } finally { made.close(); }
  });
}
