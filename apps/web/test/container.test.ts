import { expect, it } from 'vitest';
import { container } from '../container.ts';

const base = 'services: { gridkit: { x-solver: GridKit } }';

it('keeps GridKit first and routes by service key independently of the display name', () => {
  const { config, routes } = container(`
    x-service: &service
      read_only: true
    services:
      web: { <<: *service }
      lab: { <<: *service, x-solver: Research Solver }
      gridkit: { <<: *service, x-solver: GridKit }
    x-host-solvers:
      PowerWorld: host.docker.internal:8090
  `);
  expect(config).toEqual({ library: 'api/library/', solvers: [
    { name: 'GridKit', kind: 'service', base: 'api/solvers/gridkit/' },
    { name: 'Research Solver', kind: 'service', base: 'api/solvers/lab/' },
    { name: 'PowerWorld', kind: 'service', base: 'api/solvers/powerworld/' },
  ] });
  expect(routes.trim().split('\n')).toEqual([
    'import solver gridkit gridkit:8080',
    'import solver lab lab:8080',
    'import solver powerworld host.docker.internal:8090',
  ]);
});

it('includes only the declared services', () => {
  expect(container(base).routes).toBe('import solver gridkit gridkit:8080\n');
});

it.each([
  'services: { gridkit: {} }',
  'services: { gridkit: { x-solver: GridKit }, other: { x-solver: GRIDKIT } }',
  base + '\nx-host-solvers: { GridKit: localhost:8000 }',
  base + '\nx-host-solvers: { Remote: gridkit:8080 }',
  base + '\nx-host-solvers: { Remote: host:65536 }',
  base + '\nx-host-solvers: { Remote: "host:1234\\nrespond 200" }',
])('rejects missing, ambiguous or invalid solver routes (%s)', source => {
  expect(() => container(source)).toThrow();
});
