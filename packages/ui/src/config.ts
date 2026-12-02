import { solverSettings } from '@gridkit/solver/settings';
import { rendererSchema } from './preferences/renderer.js';
import { z } from 'zod';

const services = z.object({
  solver: solverSettings.default({ kind: 'service', base: 'api/solver/' }),
  library: z.string().min(1).default('api/library/'),
});
export const configSchema = services.extend({ renderer: rendererSchema.optional() });
export type Config = z.infer<typeof configSchema> & { rendererIssue?: string };

export function siteSettings(url: URL, request = fetch, timeoutMs = 5_000): () => Promise<Config> {
  async function load() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await request(url, { cache: 'no-cache', signal: controller.signal }).catch((cause: unknown) => {
        throw new Error("Cannot reach this site's settings. Check the connection.", { cause });
      });
      if (!response.ok) throw new Error(`This site's settings could not be read (${response.status}).`);
      const input = await response.json().catch(() => undefined);
      const result = services.safeParse(input);
      if (!result.success) throw new Error("This site's settings have an invalid format.");
      if (input.renderer === undefined) return result.data;
      const renderer = rendererSchema.safeParse(input.renderer);
      if (renderer.success) return { ...result.data, renderer: renderer.data };
      return { ...result.data, rendererIssue: renderer.error.issues.map(issue =>
        ['renderer', ...issue.path].join('.') + ' ' + issue.message).join('. ') };
    } catch (cause) {
      if (controller.signal.aborted) throw new Error("This site's settings request timed out.", { cause });
      throw cause;
    } finally {
      clearTimeout(timer);
    }
  }

  let pending: Promise<Config> | undefined;
  return () => pending ??= load().catch((cause: unknown) => { pending = undefined; throw cause; });
}
