/** Drag a list item by its grip. Only the insertion mark moves until the drop. */
export function reorder(list: HTMLOListElement, move: (key: string, target: string, after: boolean) => void) {
  const viewport = list.parentElement!;
  let drag: { grip: HTMLElement; row: HTMLElement; pointer: number; start: number; x: number; y: number; moving: boolean } | undefined;
  let mark: HTMLElement | undefined, frame = 0;

  function indicate() {
    if (!drag?.moving) return;
    const bounds = viewport.getBoundingClientRect();
    mark?.removeAttribute('data-drop');
    mark = undefined;
    if (drag.x < bounds.left || drag.x > bounds.right || drag.y < bounds.top || drag.y > bounds.bottom) return;
    const rows = Array.from(list.children) as HTMLElement[];
    const next = rows.find(row => {
      const box = row.getBoundingClientRect();
      return drag!.y < box.top + box.height / 2;
    });
    const target = next ?? rows.at(-1);
    if (target && target !== drag.row && next !== drag.row.nextElementSibling) {
      mark = target;
      mark.dataset['drop'] = next ? 'before' : 'after';
    }
    const speed = drag.y < bounds.top + 24 ? -6 : drag.y > bounds.bottom - 24 ? 6 : 0;
    if (speed && !frame && (speed < 0 ? viewport.scrollTop > 0 : viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 1)) {
      frame = requestAnimationFrame(() => { frame = 0; viewport.scrollTop += speed; indicate(); });
    }
  }
  function clear() {
    cancelAnimationFrame(frame); frame = 0;
    mark?.removeAttribute('data-drop'); mark = undefined;
    if (!drag) return;
    const { grip, pointer, row } = drag;
    drag = undefined;
    row.removeAttribute('data-dragging');
    if (grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer);
  }
  function down(event: PointerEvent) {
    const grip = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-grip]') : null;
    const row = grip?.closest<HTMLElement>('[data-key]');
    if (!grip || !row || !event.isPrimary || event.button !== 0) return;
    grip.setPointerCapture(event.pointerId);
    grip.closest('button')?.focus({ preventScroll: true });
    drag = { grip, row, pointer: event.pointerId, start: event.clientY, x: event.clientX, y: event.clientY, moving: false };
  }
  function track(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.moving && Math.abs(drag.y - drag.start) < 4) return;
    drag.moving = true; drag.row.dataset['dragging'] = '';
    indicate();
  }
  function up(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    track(event);
    const key = drag.row.dataset['key']!, target = mark?.dataset['key'], after = mark?.dataset['drop'] === 'after';
    clear();
    if (target !== undefined) move(key, target, after);
  }
  function cancel(event: PointerEvent) { if (drag?.pointer === event.pointerId) clear(); }
  function escape(event: KeyboardEvent) {
    if (drag && event.key === 'Escape') { clear(); event.stopPropagation(); event.preventDefault(); }
  }
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  list.addEventListener('pointerdown', down, options);
  list.addEventListener('pointermove', track, options);
  list.addEventListener('pointerup', up, options);
  list.addEventListener('pointercancel', cancel, options);
  list.addEventListener('lostpointercapture', event => { if (event.target === drag?.grip) cancel(event); }, options);
  list.addEventListener('keydown', escape, options);
  return () => { clear(); listeners.abort(); };
}
