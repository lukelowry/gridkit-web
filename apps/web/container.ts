import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import headers from './headers.json' with { type: 'json' };
import type { Config } from './src/config.ts';

const name = z.string().trim().min(1).max(48);
const compose = z.object({
  services: z.record(z.string(), z.object({
    'x-solver': name.optional(),
    profiles: z.string().array().optional(),
    depends_on: z.record(z.string(), z.object({ required: z.boolean().optional() })).optional(),
  })),
  'x-host-solvers': z.record(name, z.string()).optional(),
});

// Read the source file. Compose discards service extensions from its rendered configuration.
export function solverRoutes(source: string) {
  const { services, 'x-host-solvers': hosts } = compose.parse(parse(source, { merge: true }));
  const { gridkit, ...others } = services;
  if (!gridkit?.['x-solver'] || gridkit.profiles) throw new Error('GridKit must be an unprofiled solver.');
  type Activation = 'always' | 'service' | 'host';
  type Service = Extract<Config['solvers'][number], { kind: 'service' }>;
  const routes: { id: string; address: string; activation: Activation; solver: Service }[] = [];
  function add(id: string, name: string, address: string, activation: Activation) {
    if (!/^[a-z][a-z0-9_-]{0,47}$/.test(id) || !/^[a-z0-9][a-z0-9._-]*:[1-9]\d{0,4}$/i.test(address)
        || Number(address.split(':')[1]) > 65535)
      throw new Error(`Invalid solver route for ${name}.`);
    if (routes.some(r => r.id === id || r.solver.name.toLowerCase() === name.toLowerCase() || r.address === address))
      throw new Error(`Duplicate solver name, route or address for ${name}.`);
    routes.push({ id, address, activation, solver: { name, kind: 'service', base: `api/solvers/${id}/` } });
  }

  for (const [id, service] of Object.entries({ gridkit, ...others })) {
    if (!service['x-solver']) continue;
    if (service.profiles && services.web?.depends_on?.[id]?.required !== false)
      throw new Error(`Declare ${id} as an optional dependency of web.`);
    add(id, service['x-solver'], `${id}:8080`, service.profiles ? 'service' : 'always');
  }
  for (const [name, address] of Object.entries(hosts ?? {})) add(name.toLowerCase(), name, address.toLowerCase(), 'host');
  return routes;
}

if (import.meta.main) {
  const routes = solverRoutes(readFileSync(new URL('../../compose.yaml', import.meta.url), 'utf8'));
  const lines = routes.map(({ activation, id, address, solver }) =>
    `${activation} ${id} ${address} ${solver.base} ${JSON.stringify(solver)}\n`);
  writeFileSync(new URL('solvers', import.meta.url), lines.join(''));
  const policy = Object.entries(headers).map(([key, value]) => `\t${JSON.stringify(key)} ${JSON.stringify(value)}\n`);
  writeFileSync(new URL('headers.caddy', import.meta.url), `header {\n${policy.join('')}}\n`);
}
