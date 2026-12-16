import { rendererSchema, type RendererSettings } from 'workspace';
import { z } from 'zod';

const name = z.string().trim().min(1).max(48);
const location = z.string().trim().min(1);
const solver = z.discriminatedUnion('kind', [
  z.strictObject({ name, kind: z.literal('service'), base: location }),
  z.strictObject({ name, kind: z.literal('wasm'), module: location }),
]);

const siteSchema = z.strictObject({
  solvers: z.array(solver).min(1),
  library: z.string().trim().min(1).nullable(),
  renderer: z.unknown().optional(),
});

export type Config = Omit<z.infer<typeof siteSchema>, 'renderer'> & { renderer?: RendererSettings };
type LoadedConfig = Config & { rendererIssue?: string };

/** Only deployment settings can supply executable code, always from this site. */
export function solverAddress(item: Config['solvers'][number], site: URL): string {
  const path = item.kind === 'service' ? item.base : item.module;
  const url = new URL(path, site);
  if (url.username || url.password || /[?#]/.test(url.href) || !/^https?:$/.test(url.protocol))
    throw new Error('Enter a solver URL without credentials, query or fragment.');
  if (item.kind === 'wasm') {
    if (url.origin !== site.origin) throw new Error('Solver modules must use this site’s origin.');
  } else {
    if (url.origin !== site.origin && url.protocol !== 'https:')
      throw new Error('Use HTTPS for a remote solver.');
    url.pathname = url.pathname.replace(/\/*$/, '/');
  }
  return url.href;
}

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
      const names = new Set<string>(), addresses = new Set<string>();
      for (const item of services.solvers) {
        const key = item.name.toLowerCase(), address = solverAddress(item, url);
        if (names.has(key) || addresses.has(address)) throw new Error('Duplicate solver name or address.');
        names.add(key);
        addresses.add(address);
      }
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
