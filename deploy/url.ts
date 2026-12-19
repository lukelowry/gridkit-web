import web from './cloudflare/web/wrangler.json' with { type: 'json' };

export const webUrl = new URL('https://' + web.route.pattern);
