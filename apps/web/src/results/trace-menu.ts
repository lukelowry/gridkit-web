import type { ElementRef } from '@gridkit/library';
import type { Row, View } from 'latkit';

export type TraceMenu = (ref: ElementRef, at: { x: number; y: number }) => void;

/** Open the same element menu from either trace renderer, at the pointer or keyboard invocation. */
export function attachTraceMenu(view: View, canvas: HTMLCanvasElement, resolve: (row: Row) => ElementRef | undefined,
  selection: () => ElementRef | null, open: TraceMenu) {
  return view.on('menu', ({ hits, trigger }) => {
    const ref = hits.map(hit => resolve(hit.row)).find(Boolean) ?? (trigger.device === 'keyboard' ? selection() : null);
    if (!ref) return;
    const bounds = canvas.getBoundingClientRect();
    canvas.focus({ preventScroll: true });
    open(ref, { x: bounds.left + trigger.point[0], y: bounds.top + trigger.point[1] });
  });
}
