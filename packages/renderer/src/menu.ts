import type { ElementRef } from 'formats';
import type { Row, ViewEvents } from 'latkit';

/** What a menu acts on: the nearest thing under it that `resolve` knows, or the selection for a keyboard menu with nothing there. */
export function menuTarget({ hits, trigger }: ViewEvents['menu'],
  resolve: (row: Row) => ElementRef | undefined, selected: ElementRef | null) {
  for (const { row } of hits) {
    const ref = resolve(row);
    if (ref) return ref;
  }
  return trigger.device === 'keyboard' && hits.length === 0 ? selected : null;
}
