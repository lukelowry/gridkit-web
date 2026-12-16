import { expect, it, vi } from 'vitest';
import type { Solver } from 'solver';
import { testSolver } from '../../solver/test/models.js';
import { Solvers, type SolverChoice } from '../src/solvers.svelte.js';

function fixture() {
  const client = (): Solver => ({ ...testSolver, close: vi.fn(), start: vi.fn() });
  const gridkit = client(), andes = client();
  const first = { name: 'GridKit', address: '/a/', open: vi.fn(async () => gridkit) };
  const second = { name: 'ANDES', address: '/b/', open: vi.fn(async () => andes) };
  let busy = false;
  const services = {
    solvers: async () => [first, second],
    service: (name: string, address: string): SolverChoice => ({ name, address, open: async () => client() }),
  };
  const solvers = new Solvers(services, () => busy);
  return { solvers, first, second, gridkit, andes, lock: () => { busy = true; } };
}

it('opens only the default, preserves it on failure, then releases it with the last recording', async () => {
  const { solvers, first, second, gridkit, andes } = fixture();
  await solvers.connection.connect();
  expect(second.open).not.toHaveBeenCalled();
  second.open.mockRejectedValueOnce(new Error('Offline'));
  await expect(solvers.select(second)).rejects.toThrow('Offline');
  expect(solvers.choices).toEqual([first, second]);
  expect(solvers.selected).toBe(first);
  expect(solvers.connection.value).toBe(gridkit);
  const release = solvers.connection.retain(gridkit);
  await solvers.select(second);
  expect(solvers.connection.value).toBe(andes);
  expect(gridkit.close).not.toHaveBeenCalled();
  release();
  expect(gridkit.close).toHaveBeenCalledOnce();
  solvers.dispose();
  expect(andes.close).toHaveBeenCalledOnce();
});

it('discards a late startup answer after switching to another solver', async () => {
  const { solvers, first, second, gridkit, andes } = fixture();
  let resume!: (client: Solver) => void;
  first.open.mockReturnValueOnce(new Promise<Solver>(resolve => { resume = resolve; }));
  const startup = solvers.connection.connect();
  await vi.waitFor(() => expect(first.open).toHaveBeenCalledOnce());
  await solvers.select(second);
  resume(gridkit);
  await startup;
  expect(solvers.connection.value).toBe(andes);
  expect(gridkit.close).toHaveBeenCalledOnce();
  solvers.dispose();
});

it('leaves no connection or menu entry behind when adding a solver is cancelled', async () => {
  const { solvers, gridkit, first, second } = fixture();
  await solvers.connection.connect();
  const controller = new AbortController();
  const adding = solvers.add('Lab', '/other/', controller.signal);
  expect(solvers.switching).toBe(true);
  controller.abort();
  await expect(adding).rejects.toMatchObject({ name: 'AbortError' });
  expect(solvers.selected).toBe(first);
  expect(solvers.choices).toEqual([first, second]);
  expect(solvers.connection.value).toBe(gridkit);
  expect(solvers.disabled).toBe(false);
  solvers.dispose();
});

it('refuses duplicate endpoints and switching during a study', async () => {
  const { solvers, second, lock } = fixture();
  await solvers.connection.connect();
  const signal = new AbortController().signal;
  await expect(solvers.add('Lab', second.address, signal)).rejects.toThrow('already');
  await expect(solvers.add('gridkit', '/other/', signal)).rejects.toThrow('already');
  lock();
  await expect(solvers.select(second)).rejects.toThrow('Wait');
  expect(second.open).not.toHaveBeenCalled();
  solvers.dispose();
});
