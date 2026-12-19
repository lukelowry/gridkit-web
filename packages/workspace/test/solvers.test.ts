import { expect, it, vi } from 'vitest';
import type { Solver } from 'solver';
import { testSolver } from '../../solver/test/models.js';
import { Solvers, type SolverChoice } from '../src/solvers.svelte.js';

function fixture(engine: Solver['engine'] = testSolver.engine) {
  const client = (): Solver => ({ ...testSolver, close: vi.fn(), start: vi.fn() });
  const gridkit = client(), andes = client();
  const first = { name: 'GridKit', address: '/a/', open: vi.fn(async () => gridkit) };
  const second = { name: 'ANDES', address: '/b/', open: vi.fn(async () => andes) };
  let busy = false;
  const services = {
    solvers: async () => [first, second],
    httpSolver: (name: string, address: string): SolverChoice => ({ name, address, open: async () => ({ ...client(), engine }) }),
  };
  const solvers = new Solvers(services, () => busy);
  return { solvers, first, second, gridkit, andes, lock: () => { busy = true; } };
}

it('connects every solver once in configuration order', async () => {
  const { solvers, first, second, gridkit, andes } = fixture();
  await solvers.connect();
  expect(solvers.all.map(item => item.choice)).toEqual([first, second]);
  expect(solvers.all.map(item => item.connection.value)).toEqual([gridkit, andes]);
  expect(first.open).toHaveBeenCalledOnce();
  expect(second.open).toHaveBeenCalledOnce();
  solvers.dispose();
  expect(gridkit.close).toHaveBeenCalledOnce();
  expect(andes.close).toHaveBeenCalledOnce();
});

it('makes a ready solver available while another is still connecting', async () => {
  const { solvers, first, second, gridkit, andes } = fixture();
  let resume!: (client: Solver) => void;
  first.open.mockReturnValueOnce(new Promise<Solver>(resolve => { resume = resolve; }));
  const startup = solvers.connect();
  await vi.waitFor(() => expect(solvers.all[1]?.connection.value).toBe(andes));
  expect(solvers.all[0]?.connection.pending).toBe(true);
  expect(solvers.status).toBe('ready');
  expect(second.open).toHaveBeenCalledOnce();
  resume(gridkit);
  await startup;
  expect(first.open).toHaveBeenCalledOnce();
  solvers.dispose();
});

it('retries an offline solver without reopening its peers', async () => {
  const { solvers, first, second, andes } = fixture();
  second.open.mockRejectedValueOnce(new Error('Offline'));
  await solvers.connect();
  expect(solvers.error).toBe('Offline');
  await solvers.connect();
  expect(solvers.error).toBe('');
  expect(solvers.all[1]?.connection.value).toBe(andes);
  expect(first.open).toHaveBeenCalledOnce();
  expect(second.open).toHaveBeenCalledTimes(2);
  solvers.dispose();
});

it('removes a session solver while keeping its recording alive until released', async () => {
  const { solvers, first, second } = fixture();
  await solvers.connect();
  await solvers.add('Lab', '/lab/', new AbortController().signal);
  const lab = solvers.added[0]!, client = lab.connection.value!;
  expect(solvers.all.map(item => item.choice)).toEqual([first, second, lab.choice]);
  const release = lab.connection.retain(client);
  solvers.remove(solvers.all[0]!);
  solvers.remove(lab);
  expect(solvers.all.map(item => item.choice)).toEqual([first, second]);
  expect(client.close).not.toHaveBeenCalled();
  release();
  expect(client.close).toHaveBeenCalledOnce();
  solvers.dispose();
});

it('allows time for approval on first add while keeping automatic connections short', async () => {
  const { solvers } = fixture();
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  try {
    await solvers.connect();
    expect(timeout).toHaveBeenLastCalledWith(8_000);
    await solvers.add('Lab', '/lab/', new AbortController().signal);
    expect(timeout).toHaveBeenLastCalledWith(120_000);
  } finally {
    timeout.mockRestore();
    solvers.dispose();
  }
});

it('leaves no connection or menu entry behind when adding a solver is cancelled', async () => {
  const { solvers, gridkit, first, second } = fixture();
  await solvers.connect();
  const controller = new AbortController();
  const adding = solvers.add('Lab', '/other/', controller.signal);
  expect(solvers.adding).toBe(true);
  controller.abort();
  await expect(adding).rejects.toMatchObject({ name: 'AbortError' });
  expect(solvers.all.map(item => item.choice)).toEqual([first, second]);
  expect(solvers.all[0]?.connection.value).toBe(gridkit);
  expect(solvers.disabled).toBe(false);
  solvers.dispose();
});

it('names approved solvers from their engine and distinguishes repeated names', async () => {
  const { solvers } = fixture({ PowerWorld: '24' });
  await solvers.connect();
  const { signal } = new AbortController();
  await solvers.add('', '/one/', signal);
  await solvers.add('  ', '/two/', signal);
  expect(solvers.added.map(item => item.choice.name)).toEqual(['PowerWorld', 'PowerWorld 2']);
  solvers.dispose();
});

it('uses the native engine name even when other components appear first', async () => {
  const { solvers } = fixture({ SUNDIALS: '7', GridKit: 'develop' });
  await solvers.connect();
  await solvers.add('', '/other/', new AbortController().signal);
  expect(solvers.added[0]?.choice.name).toBe('GridKit 2');
  solvers.dispose();
});

it('refuses duplicate endpoints and additions during a study', async () => {
  const { solvers, second, lock } = fixture();
  await solvers.connect();
  const signal = new AbortController().signal;
  await expect(solvers.add('Lab', second.address, signal)).rejects.toThrow('already');
  await expect(solvers.add('gridkit', '/other/', signal)).rejects.toThrow('already');
  lock();
  await expect(solvers.add('Lab', '/other/', signal)).rejects.toThrow('Wait');
  solvers.dispose();
});
