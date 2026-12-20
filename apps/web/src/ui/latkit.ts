import { Gpu, load, type Budget } from 'latkit';
import { renderSignal } from 'workspace';

let budget: Budget = {};
let active: Gpu | undefined;
let startup: Promise<void> | undefined;

/** The site's first settings request shares startup time with GPU acquisition. */
export function rendererStartup(settings?: Promise<void>) { startup = settings; }

// LatKit uses the available memory to choose how many time samples to draw per line.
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
export async function latkit(life?: AbortSignal): Promise<Gpu> {
  const signal = renderSignal(life);
  await waitForSettings(signal);
  return active = await Gpu.shared({ budget, signal });
}

/**
 * Starts loading the GPU, and beside it the jobs module its views hand their work to, before a view asks for them. A failure
 * shows where a view asks.
 */
export function preload() {
  load({ rendering: false }).catch(() => {});
  latkit().catch(() => {});
}
