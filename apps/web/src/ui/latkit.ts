import type { ElementRef } from 'formats';
import { Gpu, load, type Budget, type Row, type ViewEvents } from 'latkit';
import { renderSignal } from 'workspace';

let budget: Budget = {};
let active: Gpu | undefined;
let startup: Promise<void> | undefined;

/** The site's first settings request shares startup time with GPU acquisition. */
export function rendererStartup(settings?: Promise<void>) { startup = settings; }

// Latkit uses the available memory to choose how many time samples to draw per line.
// Keep every line, use its extremes at wide zoom, and fetch finer samples on zoom in.
export function configureRenderer(next: Budget, denseLines = false) {
  budget = denseLines ? { bytes: 160 << 20, uploadPerFrame: 8 << 20, ...next } : next;
  if (active && !active.lost) active.budget = budget;
}

async function waitForSettings(signal: AbortSignal) {
  if (!startup) return;
  signal.throwIfAborted();
  let cancel!: () => void;
  const aborted = new Promise<never>((_, reject) => { cancel = () => reject(signal.reason); });
  signal.addEventListener('abort', cancel, { once: true });
  try { await Promise.race([startup, aborted]); }
  finally { signal.removeEventListener('abort', cancel); }
}

/** Latkit owns shared acquisition, cancellation and device recovery; the budget is set before any view draws. */
export async function latkit(signal = renderSignal()): Promise<Gpu> {
  await waitForSettings(signal);
  return active = await Gpu.shared({ budget, signal });
}

/** Warm the jobs module and workers while the shared GPU waits for site settings. Views report any failures. */
export function preload() {
  void load({ rendering: false, workers: true }).catch(() => {});
  void latkit().catch(() => {});
}

/** A keyboard menu with no focused row acts on the current selection. */
export function menuTarget({ hits, trigger }: ViewEvents['menu'],
  resolve: (row: Row) => ElementRef | undefined, selected: ElementRef | null) {
  for (const { row } of hits) {
    const ref = resolve(row);
    if (ref) return ref;
  }
  return trigger.device === 'keyboard' && hits.length === 0 ? selected : null;
}
