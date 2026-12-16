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

it('connects selected solvers independently and retains their recordings across deselection', async () => {
  const { solvers, first, second, gridkit, andes } = fixture();
  await solvers.connect();
  expect(second.open).not.toHaveBeenCalled();
  const release = solvers.find(first)!.connection.retain(gridkit);
  solvers.select(second, true);
  await vi.waitFor(() => expect(solvers.find(second)?.connection.value).toBe(andes));
  expect(solvers.selected.map(s => s.choice)).toEqual([first, second]);
  solvers.select(first, false);
  expect(solvers.selected.map(s => s.choice)).toEqual([second]);
  solvers.select(second, false);
  expect(solvers.selected).toEqual([]);
  expect(gridkit.close).not.toHaveBeenCalled();
  release();
  expect(gridkit.close).toHaveBeenCalledOnce();
  solvers.dispose();
  expect(andes.close).toHaveBeenCalledOnce();
});

it('offers other solvers while the initial connection is pending and shares a pending connection', async () => {
  const { solvers, first, second, gridkit, andes } = fixture();
  let resume!: (client: Solver) => void;
  first.open.mockReturnValueOnce(new Promise<Solver>(resolve => { resume = resolve; }));
  const startup = solvers.connect();
  await vi.waitFor(() => expect(solvers.disabled).toBe(false));
  solvers.select(second, true);
  await solvers.find(second)!.connection.connect();
  expect(solvers.find(second)?.connection.value).toBe(andes);
  expect(second.open).toHaveBeenCalledOnce();
  expect(solvers.find(first)?.connection.pending).toBe(true);
  resume(gridkit);
  await startup;
  expect(first.open).toHaveBeenCalledOnce();
  solvers.dispose();
});

it('isolates failed and obsolete connections', async () => {
  const { solvers, first, second, gridkit, andes } = fixture();
  await solvers.connect();
  second.open.mockRejectedValueOnce(new Error('Offline'));
  solvers.select(second, true);
  await vi.waitFor(() => expect(solvers.find(second)?.connection.error).toBe('Offline'));
  let resume!: (client: Solver) => void;
  second.open.mockReturnValueOnce(new Promise<Solver>(resolve => { resume = resolve; }));
  const startup = solvers.find(second)!.connection.connect();
  solvers.select(second, false);
  resume(andes);
  await startup;
  expect(solvers.find(first)?.connection.value).toBe(gridkit);
  expect(andes.close).toHaveBeenCalledOnce();
  solvers.dispose();
});

it('leaves no connection or menu entry behind when adding a solver is cancelled', async () => {
  const { solvers, gridkit, first, second } = fixture();
  await solvers.connect();
  const controller = new AbortController();
  const adding = solvers.add('Lab', '/other/', controller.signal);
  expect(solvers.adding).toBe(true);
  controller.abort();
  await expect(adding).rejects.toMatchObject({ name: 'AbortError' });
  expect(solvers.selected.map(item => item.choice)).toEqual([first]);
  expect(solvers.choices).toEqual([first, second]);
  expect(solvers.find(first)?.connection.value).toBe(gridkit);
  expect(solvers.disabled).toBe(false);
  solvers.dispose();
});

it('refuses duplicate endpoints and switching during a study', async () => {
  const { solvers, second, lock } = fixture();
  await solvers.connect();
  const signal = new AbortController().signal;
  await expect(solvers.add('Lab', second.address, signal)).rejects.toThrow('already');
  await expect(solvers.add('gridkit', '/other/', signal)).rejects.toThrow('already');
  lock();
  solvers.select(second, true);
  expect(second.open).not.toHaveBeenCalled();
  solvers.dispose();
});
