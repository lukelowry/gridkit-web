/** A link can suggest a solver path on this site. Adding it still requires confirmation. */
export function solverLink(site: URL) {
  const path = new URLSearchParams(site.hash.slice(1)).get('solver');
  if (!path?.startsWith('/') || !URL.canParse(path, site)) return;
  const url = new URL(path, site);
  if (url.origin === site.origin && !url.username && !url.password && !/[?#]/.test(url.href)) return url;
}
