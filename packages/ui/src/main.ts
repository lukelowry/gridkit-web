import './zod.js'; // before any module builds a schema
import { tick } from 'svelte';
import { connect as library } from '@gridkit/library/http';
import { connect as solver } from '@gridkit/solver/settings';
import { siteSettings } from './config.js';
import { mountUi } from './mount.js';

const base = document.baseURI;
const config = siteSettings(new URL('config.json', base));
void config().catch(() => {}); // Start both services' shared request before mounting.

mountUi(document.getElementById('app')!, {
  renderer: async () => {
    const site = await config();
    if (site.rendererIssue) throw new Error(site.rendererIssue);
    return site.renderer ?? {};
  },
  solver: async signal => solver((await config()).solver, base, signal),
  library: async signal => library({ base: new URL((await config()).library, base).href }, signal),
});
void tick().then(() => document.getElementById('startup')?.remove());
