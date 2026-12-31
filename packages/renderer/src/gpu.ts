import { Gpu, load, type Budget } from 'latkit';

/** What a site sets of the renderer: its memory, and how long it may take to start. */
export interface RendererOptions { readonly budget?: Budget; readonly deadlineMs?: number }

let options: RendererOptions = {}, dense = false;
let started: Promise<void> | undefined;
let active: Gpu | undefined;

// latkit uses the memory available to choose how many time samples to draw per line. Many lines get more of it: every line is
// kept, by its extremes at a wide zoom, and finer samples are fetched on zooming in.
const budget = (): Budget => dense ? { bytes: 160 << 20, uploadPerFrame: 8 << 20, ...options.budget } : options.budget ?? {};
function configure() { if (active && !active.lost) active.budget = budget(); }

/**
 * Starts the renderer as the page opens: its modules load while the site's `settings` are read, and the GPU opens with them. Views
 * report what fails.
 */
export function startRenderer(settings: Promise<RendererOptions>) {
  started = settings.then(next => { options = next; }, () => {});
  void load({ rendering: false, workers: true }).catch(() => {});
  void latkit().catch(() => {});
}

/** Whether a plot draws more lines than fit the usual budget. */
export function denseLines(next: boolean) {
  if (dense === next) return;
  dense = next;
  configure();
}

/** `life`, ended too once the renderer has taken longer to start than the site allows. */
export function renderSignal(life?: AbortSignal): AbortSignal {
  const deadline = AbortSignal.timeout(options.deadlineMs ?? 30_000);
  return life ? AbortSignal.any([life, deadline]) : deadline;
}

/** The page's one GPU. latkit shares it between views and recovers a lost one; its budget is set before any view draws. */
export async function latkit(signal = renderSignal()): Promise<Gpu> {
  if (started) {
    signal.throwIfAborted();
    let leave!: () => void;
    const left = new Promise<never>((_, reject) => { leave = () => reject(signal.reason as Error); });
    signal.addEventListener('abort', leave, { once: true });
    try { await Promise.race([started, left]); }
    finally { signal.removeEventListener('abort', leave); }
  }
  return active = await Gpu.shared({ budget: budget(), signal });
}
