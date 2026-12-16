import { rendererSchema, type RendererSettings } from '@gridkit/workspace';
import { z } from 'zod';

const location = z.string().trim().min(1);
const siteSchema = z.strictObject({
  solver: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('service'), base: location }),
    z.strictObject({ kind: z.literal('gridkit-wasm'), module: location }),
  ]).nullable(),
  library: location.nullable(),
  renderer: z.unknown().optional(),
});

export type Config = Omit<z.infer<typeof siteSchema>, 'renderer'> & { renderer?: RendererSettings };
type LoadedConfig = Config & { rendererIssue?: string };

export function siteSettings(url: URL, request = fetch, timeoutMs = 5_000): () => Promise<LoadedConfig> {
  async function load() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await request(url, { cache: 'no-cache', signal: controller.signal }).catch((cause: unknown) => {
        throw new Error("Cannot reach this site's settings. Check the connection.", { cause });
      });
      if (!response.ok) throw new Error(`This site's settings could not be read (${response.status}).`);
      const input = await response.json().catch(() => undefined);
      const result = siteSchema.safeParse(input);
      if (!result.success) throw new Error("This site's settings have an invalid format.");
      const { renderer, ...services } = result.data;
      const { solver } = services;
      if (solver?.kind === 'service' && new URL(solver.base, url).origin !== url.origin)
        throw new Error("The solver must use this site's origin.");
      if (renderer === undefined) return services;
      const parsed = rendererSchema.safeParse(renderer);
      if (parsed.success) return { ...services, renderer: parsed.data };
      return { ...services, rendererIssue: parsed.error.issues.map(issue =>
        ['renderer', ...issue.path].join('.') + ' ' + issue.message).join('. ') };
    } catch (cause) {
      if (controller.signal.aborted) throw new Error("This site's settings request timed out.", { cause });
      throw cause;
    } finally {
      clearTimeout(timer);
    }
  }

  let pending: Promise<LoadedConfig> | undefined;
  return () => pending ??= load().catch((cause: unknown) => { pending = undefined; throw cause; });
}
