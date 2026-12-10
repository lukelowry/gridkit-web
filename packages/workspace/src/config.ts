import { solverSettings, type SolverSettings } from '@gridkit/solver/settings';
import { rendererSchema, type RendererSettings } from './preferences/renderer.js';
import { z } from 'zod';

export interface Config {
  readonly solver: SolverSettings;
  readonly library: string;
  readonly renderer?: RendererSettings;
}

const siteSchema = z.strictObject({
  solver: solverSettings.default({ kind: 'service' }),
  library: z.string().min(1).default('api/library/'),
  renderer: z.unknown().optional(),
});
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
