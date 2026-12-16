/** A public deployment or its local preview. */
export function deploymentUrl(name: 'WEB_URL' | 'LIBRARY_URL') {
  const value = process.env[name]?.trim();
  if (!value) throw new Error('Set ' + name + ' to the public URL.');
  const url = new URL(value);
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!local && url.protocol !== 'https:') || url.username || url.password || /[?#]/.test(value))
    throw new Error(name + ' must be an HTTPS URL without credentials, query or fragment.');
  url.pathname = url.pathname.replace(/\/*$/, '/');
  return url;
}
