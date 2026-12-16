import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import headers from './headers.json' with { type: 'json' };
import type { Config } from './src/config.ts';

const name = z.string().trim().min(1).max(48);
const compose = z.object({
  services: z.record(z.string(), z.object({ 'x-solver': name.optional(), profiles: z.string().array().optional() })),
  'x-host-solvers': z.record(name, z.string()).optional(),
});

// Read the source file. Compose discards service extensions from its rendered configuration.
export function container(source: string, profiles = '') {
  const { services, 'x-host-solvers': hosts } = compose.parse(parse(source, { merge: true }));
  const { gridkit, ...others } = services, active = new Set(profiles.split(','));
  if (!gridkit?.['x-solver']) throw new Error('Declare x-solver on the gridkit service.');
  const routes: { id: string; name: string; address: string }[] = [];
  function add(id: string, name: string, address: string) {
    if (!/^[a-z][a-z0-9_-]{0,47}$/.test(id) || !/^[a-z0-9][a-z0-9._-]*:[1-9]\d{0,4}$/i.test(address)
        || Number(address.split(':')[1]) > 65535)
      throw new Error(`Invalid solver route for ${name}.`);
    if (routes.some(r => r.id === id || r.name.toLowerCase() === name.toLowerCase() || r.address === address))
      throw new Error(`Duplicate solver name, route or address for ${name}.`);
    routes.push({ id, name, address });
  }

  for (const [id, service] of Object.entries({ gridkit, ...others })) {
    if (service['x-solver'] && (service.profiles?.some(profile => active.has(profile)) ?? true)) add(id, service['x-solver'], `${id}:8080`);
  }
  // A solver on the host has no service to hold its profile, so its route is its profile.
  for (const [name, address] of Object.entries(hosts ?? {}))
    if (active.has(name.toLowerCase())) add(name.toLowerCase(), name, address.toLowerCase());
  const config: Config = {
    library: 'api/library/',
    solvers: routes.map(({ id, name }) => ({ name, kind: 'service', base: `api/solvers/${id}/` })),
  };
  return { config, routes: routes.map(({ id, address }) => `import solver ${id} ${address}\n`).join('') };
}

if (import.meta.main) {
  const { config, routes } = container(readFileSync(new URL('../../compose.yaml', import.meta.url), 'utf8'), process.env.COMPOSE_PROFILES);
  writeFileSync(new URL('dist/config.json', import.meta.url), JSON.stringify(config) + '\n');
  writeFileSync(new URL('solvers.caddy', import.meta.url), routes);
  const policy = Object.entries(headers).map(([key, value]) => `\t${JSON.stringify(key)} ${JSON.stringify(value)}\n`);
  writeFileSync(new URL('headers.caddy', import.meta.url), `header {\n${policy.join('')}}\n`);
}
