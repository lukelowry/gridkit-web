import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { solverRoutes } from '../container.ts';

const base = 'services: { gridkit: { x-solver: GridKit } }';

it('exposes only GridKit unconditionally in the default Compose stack', () => {
  const routes = solverRoutes(readFileSync(new URL('../../../compose.yaml', import.meta.url), 'utf8'));
  expect(routes.filter(route => route.activation === 'always').map(route => route.id)).toEqual(['gridkit']);
});

it('keeps GridKit first and uses the same route for the proxy and the UI', () => {
  const routes = solverRoutes(`
    x-service: &service
      read_only: true
    services:
      web: { <<: *service, depends_on: { lab: { condition: service_started, required: false } } }
      lab: { <<: *service, x-solver: Research Solver, profiles: [lab] }
      gridkit: { <<: *service, x-solver: GridKit }
    x-host-solvers:
      PowerWorld: host.docker.internal:8090
  `);
  expect(routes).toEqual([
    { id: 'gridkit', address: 'gridkit:8080', activation: 'always',
      solver: { name: 'GridKit', kind: 'service', base: 'api/solvers/gridkit/' } },
    { id: 'lab', address: 'lab:8080', activation: 'service',
      solver: { name: 'Research Solver', kind: 'service', base: 'api/solvers/lab/' } },
    { id: 'powerworld', address: 'host.docker.internal:8090', activation: 'host',
      solver: { name: 'PowerWorld', kind: 'service', base: 'api/solvers/powerworld/' } },
  ]);
});

it.each([
  'services: { gridkit: {} }',
  'services: { gridkit: { x-solver: GridKit }, lab: { x-solver: Research, profiles: [lab] } }',
  'services: { gridkit: { x-solver: GridKit, profiles: [lab] } }',
  'services: { gridkit: { x-solver: GridKit }, other: { x-solver: GRIDKIT } }',
  base + '\nx-host-solvers: { GridKit: localhost:8000 }',
  base + '\nx-host-solvers: { Remote: gridkit:8080 }',
  base + '\nx-host-solvers: { Remote: host:65536 }',
  base + '\nx-host-solvers: { Remote: "host:1234\\nrespond 200" }',
])('rejects missing, ambiguous or invalid solver routes (%s)', source => {
  expect(() => solverRoutes(source)).toThrow();
});
