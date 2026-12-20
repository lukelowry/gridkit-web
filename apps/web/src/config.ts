import { rendererSchema, type RendererSettings } from 'workspace';
import { z } from 'zod';

const name = z.string().trim().min(1).max(48);
const location = z.string().trim().min(1);
const solver = z.strictObject({ name, kind: z.enum(['http', 'wasm']), address: location });

const siteSchema = z.strictObject({
  solvers: z.array(solver).min(1),
  library: z.unknown(),
  renderer: z.unknown().optional(),
});

type SiteSolver = z.infer<typeof solver>;
export type Config = { solvers: SiteSolver[]; library: string | null; renderer?: RendererSettings };
type LoadedConfig = Config & { libraryIssue?: string; rendererIssue?: string };

function serviceUrl(url: URL, site: URL, service: 'solver' | 'library'): URL {
  if (!/^https?:$/.test(url.protocol)) throw new Error(`Enter an HTTPS ${service} URL.`);
  if (url.username || url.password || /[?#]/.test(url.href))
    throw new Error(`Enter a ${service} URL without credentials, query or fragment.`);
  // Only this site's own services may answer without HTTPS.
  if (url.origin !== site.origin && url.protocol !== 'https:') throw new Error(`Enter an HTTPS ${service} URL.`);
  return url;
}

function siteLibrary(value: unknown, site: URL) {
  if (value === null) return { library: null };
  const invalid = { library: null, libraryIssue: 'Invalid library URL.' };
  if (typeof value !== 'string' || !value.trim()) return invalid;
  try { return { library: serviceUrl(new URL(value.trim(), site), site, 'library').href }; }
  catch (cause) {
    return cause instanceof TypeError ? invalid : { library: null, libraryIssue: (cause as Error).message };
  }
}

/** Only deployment settings can supply executable code, always from this site. */
export function solverAddress(kind: SiteSolver['kind'], url: URL, site: URL) {
  serviceUrl(url, site, 'solver');
  if (kind === 'wasm') {
    if (url.origin !== site.origin) throw new Error('Solver modules must use this site’s origin.');
  } else {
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
      const { renderer, library, solvers } = result.data;
      const names = new Set<string>(), addresses = new Set<string>();
      const resolved = solvers.map(item => {
        const key = item.name.toLowerCase(), address = solverAddress(item.kind, new URL(item.address, url), url);
        if (names.has(key) || addresses.has(address)) throw new Error('Duplicate solver name or address.');
        names.add(key);
        addresses.add(address);
        return { ...item, address };
      });
      const services = { ...siteLibrary(library, url), solvers: resolved };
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
