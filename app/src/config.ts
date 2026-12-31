import { rendererSchema, type SiteRenderer } from './preferences.js';
import { z } from 'zod';

const siteSchema = z.strictObject({
  solver: z.string().trim().min(1),
  library: z.unknown(),
  renderer: z.unknown().optional(),
});

export type Config = { solver: string; library: string | null; renderer?: SiteRenderer };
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
function siteSolver(value: string, site: URL) {
  const url = serviceUrl(new URL(value, site), site, 'solver');
  if (url.origin !== site.origin) throw new Error('The solver must use this site’s origin.');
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
      const { renderer, library, solver } = result.data;
      const services = { ...siteLibrary(library, url), solver: siteSolver(solver, url) };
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
