import { tick } from 'svelte';
import { mountUi } from './mount.js';
import { services } from './services.js';

mountUi(document.getElementById('app')!, services(new URL(document.baseURI)));
void tick().then(() => document.getElementById('startup')?.remove());
