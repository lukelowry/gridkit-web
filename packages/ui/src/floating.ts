import { observeViewport, viewportBounds } from './viewport.js';

type FloatingOrigin = HTMLElement | { readonly x: number; readonly y: number };

/** Tracks only an open overlay; resize, content and scroll changes share one scheduled layout pass. */
export function trackFloating(popup: HTMLElement, origin: () => FloatingOrigin, align: 'start' | 'center' | 'end' | 'side') {
  let frame = 0, stop: (() => void) | undefined;
  let lastWidth = 0, lastHeight = 0;
  const set = (key: 'maxWidth' | 'maxHeight' | 'left' | 'top', value: number) => {
    const next = Math.max(0, value) + 'px';
    if (popup.style[key] !== next) popup.style[key] = next;
  };
  function position() {
    frame = 0;
    if (!popup.matches(':popover-open')) return;
    const viewport = viewportBounds(), margin = 8, gap = 6;
    const leftEdge = viewport.left + margin, topEdge = viewport.top + margin;
    const rightEdge = viewport.right - margin, bottomEdge = viewport.bottom - margin;
    set('maxWidth', viewport.width - margin * 2);
    // Measure unconstrained content once, then fit it to the available side.
    // Removing the height limit can clamp scrollTop to zero, losing the focused palette on a second layout.
    const scrollTop = popup.scrollTop;
    popup.style.maxHeight = 'none';
    const { width, height: desired } = popup.getBoundingClientRect();
    const anchor = origin();
    let left: number, top: number, room = Math.max(0, viewport.height - margin * 2);
    /** Whether it fits whole beside `anchor`, and neither under nor over it. */
    function besides({ left, right, top, bottom }: DOMRect) {
      return Math.max(bottomEdge - bottom, top - topEdge) - gap < desired && desired <= room && Math.max(rightEdge - right, left - leftEdge) - gap >= width;
    }
    if (anchor instanceof HTMLElement && (align === 'side' || !anchor.closest('[popover]') && besides(anchor.getBoundingClientRect()))) {
      // A row's menu opens against the menu the row is in; a button's, clear of the button.
      const bounds = anchor.getBoundingClientRect(), parent = anchor.closest('[popover]'), space = parent ? 0 : gap;
      const panel = (parent ?? anchor).getBoundingClientRect();
      const right = rightEdge - panel.right - space, leftRoom = panel.left - space - leftEdge;
      const below = bottomEdge - panel.bottom, above = panel.top - topEdge;
      if (Math.max(right, leftRoom) < width && Math.max(below, above) >= desired) {
        // Keep both menus readable when a narrow viewport has room to stack them.
        const down = below >= desired || below >= above;
        room = down ? below : above;
        left = panel.left;
        top = down ? panel.bottom : panel.top - Math.min(room, desired);
      } else {
        // Continue in the same direction while there is room to keep the parent menus visible.
        const previous = parent?.parentElement?.closest('[popover]')?.getBoundingClientRect();
        const openingLeft = previous && panel.right <= previous.left + 1;
        const toRight = right >= width ? !openingLeft || leftRoom < width : right >= leftRoom;
        left = toRight ? panel.right + space : panel.left - space - width;
        top = bounds.top;
      }
    } else if (anchor instanceof HTMLElement) {
      const bounds = anchor.getBoundingClientRect();
      const below = Math.max(0, bottomEdge - bounds.bottom - gap);
      const above = Math.max(0, bounds.top - gap - topEdge);
      const down = below >= desired || below >= above;
      room = Math.min(room, down ? below : above);
      left = bounds.left + (bounds.width - width) * { start: 0, center: 0.5, end: 1, side: 0 }[align];
      top = down ? bounds.bottom + gap : bounds.top - gap - Math.min(desired, room);
    } else {
      left = anchor.x + width > rightEdge ? anchor.x - width : anchor.x;
      top = anchor.y + desired > bottomEdge ? anchor.y - Math.min(desired, room) : anchor.y;
    }
    const height = Math.min(desired, room);
    set('maxHeight', room);
    set('left', Math.max(leftEdge, Math.min(left, rightEdge - width)));
    set('top', Math.max(topEdge, Math.min(top, bottomEdge - height)));
    const bounds = popup.getBoundingClientRect();
    if (scrollTop) popup.scrollTop = scrollTop;
    lastWidth = bounds.width; lastHeight = bounds.height;
    popup.dataset['positioned'] = '';
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(position); }
  function start() {
    if (stop) return;
    // WebKit caches intrinsic row heights when opening an unconstrained popover.
    set('maxWidth', viewportBounds().width - 16);
    const unobserve = observeViewport(schedule);
    const resize = new ResizeObserver(() => {
      const bounds = popup.getBoundingClientRect();
      if (bounds.width !== lastWidth || bounds.height !== lastHeight) schedule();
    });
    const mutation = new MutationObserver(schedule);
    resize.observe(popup);
    mutation.observe(popup, { childList: true, subtree: true, characterData: true });
    function scroll(event: Event) {
      const anchor = origin();
      if (anchor instanceof HTMLElement && event.target instanceof Element && event.target.contains(anchor)) schedule();
    }
    document.addEventListener('scroll', scroll, true);
    stop = () => {
      delete popup.dataset['positioned'];
      unobserve(); resize.disconnect(); mutation.disconnect();
      document.removeEventListener('scroll', scroll, true);
      cancelAnimationFrame(frame); frame = 0; stop = undefined;
    };
    // beforetoggle runs before the top layer opens; size it in the same turn, before paint.
    queueMicrotask(() => {
      if (!stop) return;
      if (popup.matches(':popover-open')) { cancelAnimationFrame(frame); position(); }
      else schedule();
    });
  }
  function toggle(event: ToggleEvent) { if (event.newState === 'open') start(); else stop?.(); }
  popup.addEventListener('beforetoggle', toggle);
  if (popup.matches(':popover-open')) start();
  return () => { stop?.(); popup.removeEventListener('beforetoggle', toggle); };
}
