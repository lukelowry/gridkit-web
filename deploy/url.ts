import web from './cloudflare/web/wrangler.json' with { type: 'json' };
import library from './cloudflare/library/wrangler.json' with { type: 'json' };

export const webUrl = new URL('https://' + web.route.pattern);
export const libraryUrl = new URL('https://' + library.route.pattern);
