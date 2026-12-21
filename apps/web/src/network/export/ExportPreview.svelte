<script lang="ts">
  import type { Rect } from 'latkit';
  import type { ExportRequest } from 'workspace';
  import Icon from '../../ui/Icon.svelte';
  import ResizeHandle from '../../ui/ResizeHandle.svelte';
  import { composition, networkRect, type Drawing, type NetworkCamera, type Placement } from './export.js';

  let { request, drawing, image, alt, transparent, locked, time, enlarge, onplace, onresize }: {
    request: ExportRequest; drawing: Drawing;
    image: { url: string; drawing: Drawing; camera: NetworkCamera } | undefined;
    alt: string; transparent: boolean; locked: boolean; time?: number | undefined;
    enlarge?: (() => void) | undefined;
    onplace: (placement?: Placement) => void;
    onresize: (share?: number) => void;
  } = $props();

  const id = $props.id();
  let width = $state(0), height = $state(0);
  let drag = $state<{ pointer: number; x: number; y: number; dx: number; dy: number }>();
  let resizing = $state<number>();
  const layout = $derived(composition(request, drawing));
  const right = $derived(!!request.plot?.dock.right);
  const span = $derived(right ? width * (1 - 2 * layout.main[0]) : height * (1 - 2 * layout.main[1]));
  const shown = $derived(resizing === undefined || !span ? layout : composition(request, { ...drawing, share: resizing / span }));
  const network = $derived(networkRect(shown));
  const source = $derived(image && composition(request, image.drawing));
  const moving = $derived(drag || resizing !== undefined || drawing.placement !== image?.drawing.placement || drawing.share !== image?.drawing.share);
  const disabled = $derived(locked || !image);
  const current = $derived(drawing.placement ?? (image && { x: 0, y: 0, camera: image.camera }));
  const zoomFactor = $derived(current && image ? 2 ** (current.camera.zoom - image.camera.zoom) : 1);
  const dx = $derived((drag?.dx ?? 0) + ((current?.x ?? 0) - (image?.drawing.placement?.x ?? 0) * zoomFactor) * network[2] * width);
  const dy = $derived((drag?.dy ?? 0) + ((current?.y ?? 0) - (image?.drawing.placement?.y ?? 0) * zoomFactor) * network[3] * height);

  function rect([x, y, w, h]: Rect) {
    return `left:${100*x}%;top:${100*y}%;width:${100*w}%;height:${100*h}%`;
  }
  // During a gesture, move the last frame immediately. The next shot replaces it at the new camera.
  function crop([x, y, w, h]: Rect) {
    return rect([-x / w, -y / h, 1 / w, 1 / h]);
  }
  function move(x: number, y: number) {
    if (disabled || !current || !width || !height) return;
    onplace({ camera: current.camera, x: current.x + x / (width * network[2]), y: current.y + y / (height * network[3]) });
  }
  function zoom(stops: number, x = 0, y = 0) {
    if (disabled || !current || drag) return;
    const factor = 2 ** stops;
    onplace({ camera: { ...current.camera, zoom: current.camera.zoom + stops },
      x: x + (current.x - x) * factor, y: y + (current.y - y) * factor });
  }
  function wheel(node: HTMLButtonElement) {
    function scroll(event: WheelEvent) {
      if (disabled || !event.deltaY) return;
      event.preventDefault();
      const box = node.getBoundingClientRect();
      const delta = event.deltaMode ? Math.sign(event.deltaY) * 100 : event.deltaY;
      zoom(Math.max(-.5, Math.min(.5, -delta / 400)), (event.clientX - box.left) / box.width - .5, (event.clientY - box.top) / box.height - .5);
    }
    node.addEventListener('wheel', scroll, { passive: false });
    return () => node.removeEventListener('wheel', scroll);
  }
  function start(event: PointerEvent & { currentTarget: HTMLButtonElement }) {
    if (!event.isPrimary || event.button !== 0 || disabled) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0 };
    event.preventDefault();
  }
  function pan(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    drag.dx = event.clientX - drag.x;
    drag.dy = event.clientY - drag.y;
  }
  function finish(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    if (event.type === 'pointerup' && (drag.dx || drag.dy)) move(event.clientX - drag.x, event.clientY - drag.y);
    drag = undefined;
  }
  function keydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 40 : 5;
    switch (event.key) {
      case 'ArrowLeft': move(-step, 0); break;
      case 'ArrowRight': move(step, 0); break;
      case 'ArrowUp': move(0, -step); break;
      case 'ArrowDown': move(0, step); break;
      case '+': case '=': zoom(.25); break;
      case '-': zoom(-.25); break;
      case 'Home': case 'Enter': case ' ': onplace(); break;
      case 'Escape': if (!drag) return; drag = undefined; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<div class="toolbar">
  {#if enlarge}<h3>Preview</h3>{/if}
  {#if time !== undefined}<span>{time.toFixed(2)} s</span>{/if}
  <div class="tools">
    <button type="button" class="c-icon-btn" aria-label="Zoom out" title="Zoom out" {disabled} onclick={() => zoom(-.25)}><Icon name="remove" /></button>
    <button type="button" class="c-icon-btn" aria-label="Zoom in" title="Zoom in" {disabled} onclick={() => zoom(.25)}><Icon name="add" /></button>
    <button type="button" class="c-icon-btn" aria-label="Reset composition" title="Reset composition"
      disabled={disabled || (!drawing.placement && drawing.share === undefined)} onclick={() => { onplace(); onresize(); }}><Icon name="undo" /></button>
    {#if enlarge}
      <button type="button" class="enlarge" aria-label="Enlarge preview" aria-haspopup="dialog" {disabled} onclick={enlarge}><Icon name="fit" />Enlarge</button>
    {/if}
  </div>
</div>
<div class="picture-area">
  <div class={['picture', { clear: transparent }]} style:--ratio={drawing.size.layout[0] / drawing.size.layout[1]}
    bind:clientWidth={width} bind:clientHeight={height}>
    {#if image && source}
      {#if moving}
        {@const original = networkRect(source)}
        <div class="layer" style={rect(network)}>
          <div class="moving" style:width={`${original[2] * width}px`} style:height={`${original[3] * height}px`}
            style:transform={`translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${zoomFactor})`}>
            <img src={image.url} {alt} draggable="false" style={crop(original)} />
          </div>
        </div>
      {:else}
        <img class="frame" src={image.url} {alt} draggable="false" />
      {/if}
      <button type="button" class={['pan', { dragging: !!drag }]} style={rect(network)} {disabled} aria-label="Position network"
        title="Drag or use arrow keys to move. Scroll or use + and − to zoom." {@attach wheel}
        onpointerdown={start} onpointermove={pan} onpointerup={finish} onpointercancel={finish} onlostpointercapture={finish} onkeydown={keydown}></button>
      {#if shown.plot && source.plot}
        <div class="plot" id={id} style={rect(shown.plot)}>
          {#if moving}<div class="layer"><img src={image.url} alt="" draggable="false" style={crop(source.plot)} /></div>{/if}
          {#if !locked && span >= 2 && layout.plot}
            <ResizeHandle edge={right ? 'left' : 'top'} controls={id} label="Monitor plot size"
              value={Math.round(resizing ?? (right ? layout.plot[2] * width : layout.plot[3] * height))}
              min={Math.max(1, Math.round(.05 * span))} max={Math.min(Math.floor(span - 1), Math.round(.95 * span))}
              onpreview={next => { resizing = next ?? undefined; }} oncommit={next => onresize(next / span)} onreset={() => onresize()} />
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .toolbar, .tools { display: flex; align-items: center; }
  .toolbar { gap: var(--spacing-sm); flex: none; }
  .toolbar span { color: var(--color-text-2); font: var(--type-compact); font-variant-numeric: tabular-nums; }
  .tools { margin-inline-start: auto; }
  .enlarge { display: flex; align-items: center; gap: var(--spacing-xs); margin-inline-start: var(--spacing-sm); }
  .picture-area { container-type: size; display: grid; place-items: center; flex: 1; min-height: 0; }
  .picture { position: relative; width: min(100cqw, calc(100cqh * var(--ratio))); aspect-ratio: var(--ratio);
    border-radius: var(--radius-sm); outline: 1px solid var(--color-border); background: var(--color-surface-1); overflow: hidden; }
  .picture.clear { background: repeating-conic-gradient(var(--color-surface-1) 0 25%, var(--color-surface-2) 0 50%) 0 0 / 16px 16px; }
  .plot, .layer, img, .moving, .pan { position: absolute; }
  .layer, .moving { overflow: hidden; pointer-events: none; }
  .layer { inset: 0; }
  .moving { left: 50%; top: 50%; }
  .frame { inset: 0; width: 100%; height: 100%; }
  img { max-width: none; user-select: none; }
  .pan, .pan:hover:not(:disabled) { min-height: 0; padding: 0; background: transparent; touch-action: none; }
  .pan:enabled { cursor: grab; }
  .pan.dragging { cursor: grabbing; }
  .pan:focus-visible { outline-offset: -3px; }
  @media (max-width: 420px) {
    .enlarge { margin-inline-start: 0; padding-inline: var(--spacing-xs); }
    .enlarge :global(svg) { display: none; }
    .toolbar { gap: var(--spacing-xs); flex-wrap: wrap; }
  }
</style>
