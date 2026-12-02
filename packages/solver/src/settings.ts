import { z } from 'zod';
import type { Solver } from './index.js';

export const solverSettings = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('service'), base: z.string().min(1) }),
  z.object({ kind: z.literal('gridkit-wasm'), module: z.string().min(1) }),
]);

export type SolverSettings = z.infer<typeof solverSettings>;

export async function connect(settings: SolverSettings, baseURI: string, signal: AbortSignal): Promise<Solver | null> {
  switch (settings.kind) {
    case 'service': return (await import('./http/index.js')).connect({ base: new URL(settings.base, baseURI).href }, signal);
    case 'gridkit-wasm': return (await import('./wasm/index.js')).connect({ module: new URL(settings.module, baseURI).href }, signal);
  }
}
