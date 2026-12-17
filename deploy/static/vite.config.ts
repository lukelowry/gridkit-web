import { defineConfig } from 'vitest/config';
import web from '../../apps/web/vite.config.ts';
import { webUrl } from '../url.ts';

export default defineConfig({
  ...web,
  plugins: [web.plugins, {
    name: 'site-url',
    transformIndexHtml: () => [
      { tag: 'link', attrs: { rel: 'canonical', href: webUrl.href } },
      { tag: 'meta', attrs: { property: 'og:url', content: webUrl.href } },
    ],
  }],
});
