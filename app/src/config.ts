import { rendererSchema, type SiteRenderer } from './preferences.js';
import { z } from 'zod';

const siteSchema = z.strictObject({
  library: z.unknown(),
  renderer: z.unknown().optional(),
});

type Config = { library: string | null; libraryIssue?: string; renderer?: SiteRenderer; rendererIssue?: string };

function libraryUrl(value: string, site: URL) {
  const url = new URL(value, site);
  // Only this site's own library may answer without HTTPS.
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.origin === site.origin)) throw new Error('Enter an HTTPS library URL.');
  if (url.username || url.password || /[?#]/.test(url.href)) throw new Error('Enter a library URL without credentials, query or fragment.');
  return url.href;
}

function siteLibrary(value: unknown, site: URL) {
  if (value === null) return { library: null };
  const invalid = { library: null, libraryIssue: 'Invalid library URL.' };
  if (typeof value !== 'string' || !value.trim()) return invalid;
  try { return { library: libraryUrl(value.trim(), site) }; }
  catch (cause) {
    return cause instanceof TypeError ? invalid : { library: null, libraryIssue: (cause as Error).message };
  }
}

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
      const result = siteSchema.safeParse(input);
      if (!result.success) throw new Error("This site's settings have an invalid format.");
      const { renderer } = result.data, library = siteLibrary(result.data.library, url);
      if (renderer === undefined) return library;
      const parsed = rendererSchema.safeParse(renderer);
      if (parsed.success) return { ...library, renderer: parsed.data };
      return { ...library, rendererIssue: parsed.error.issues.map(issue =>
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
