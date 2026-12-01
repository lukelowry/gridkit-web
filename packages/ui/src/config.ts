import { solverSettings } from '@gridkit/solver/settings';
import { z } from 'zod';

export const configSchema = z.object({
  solver: solverSettings.default({ kind: 'service', base: 'api/solver/' }),
  library: z.string().min(1).default('api/library/'),
});
export type Config = z.infer<typeof configSchema>;

export function siteSettings(url: URL, request = fetch, timeoutMs = 5_000): () => Promise<Config> {
  async function load() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await request(url, { cache: 'no-cache', signal: controller.signal }).catch((cause: unknown) => {
        throw new Error("Cannot reach this site's settings. Check the connection.", { cause });
      });
      if (!response.ok) throw new Error(`This site's settings could not be read (${response.status}).`);
      const result = configSchema.safeParse(await response.json().catch(() => undefined));
      if (!result.success) throw new Error("This site's settings have an invalid format.");
      return result.data;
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
