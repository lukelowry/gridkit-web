import type { EngineCommand, EngineEvent } from './engine.js';
import { Output } from './output.js';
import { paths } from './paths.js';

/** The parts of GridKit's Emscripten module a run uses. */
interface GridKit {
  FS: {
    mkdir(path: string): void;
    writeFile(path: string, data: string | Uint8Array, options?: { canOwn: boolean }): void;
    makedev(major: number, minor: number): number;
    registerDevice(device: number, operations: { write(stream: unknown, bytes: Int8Array, offset: number, length: number): number }): void;
    mkdev(path: string, device: number): void;
  };
  callMain(args: string[]): number;
}
type CreateGridKit = (options: {
  quit(status: number, cause: unknown): never;
  print(text: string): void;
  printErr(text: string): void;
  instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void): object;
}) => Promise<GridKit>;

const post = (event: EngineEvent, transfer: Transferable[] = []) => self.postMessage(event, { transfer });
const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

/** GridKit, instantiated from the module the solver compiled, ahead of its run. */
async function prepare(module: string, wasm: WebAssembly.Module) {
  const { default: create } = await import(/* @vite-ignore */ module) as { default: CreateGridKit };
  const report = (text: string) => post({ kind: 'log', text });
  return create({
    // quit hands control back here, where Node would end the process.
    quit: (_status, cause) => { throw cause; },
    print: report,
    printErr: report,
    instantiateWasm: (imports, done) => { void WebAssembly.instantiate(wasm, imports).then(done); return {}; },
  });
}
let ready: Promise<GridKit> | undefined;

// One run. GridKit's main holds this worker until it returns, so the solver stops a run by ending the worker.
self.onmessage = async ({ data }: MessageEvent<EngineCommand>) => {
  if (data.kind === 'prepare') {
    ready = prepare(data.module, data.wasm);
    // The solver hears this worker can take a run, or why it cannot.
    ready.then(() => post({ kind: 'ready' }), (cause: unknown) => post({ kind: 'error', code: 'simulation', message: messageOf(cause) }));
    return;
  }
  const output = new Output(post);
  let ended: Extract<EngineEvent, { kind: 'exit' | 'error' }>;
  try {
    if (!ready) throw new Error('GridKit was given a run before its module.');
    const gridkit = await ready, { solver, files } = data;
    const { FS } = gridkit, device = FS.makedev(64, 0);
    FS.mkdir('/run');
    FS.mkdir(paths.files);
    // The file system keeps each file's bytes as read, rather than a copy of them.
    for (const [name, file] of Object.entries(files)) FS.writeFile(`${paths.files}/${name}`, new Uint8Array(await file.arrayBuffer()), { canOwn: true });
    FS.writeFile(paths.solver, JSON.stringify(solver));
    FS.registerDevice(device, { write: (_stream, bytes, offset, length) => {
      output.write(new Uint8Array(bytes.buffer, bytes.byteOffset + offset, length));
      return length;
    } });
    FS.mkdev(paths.output, device);
    ended = { kind: 'exit', status: gridkit.callMain([paths.solver]) };
  } catch (cause) {
    ended = { kind: 'error', code: 'simulation', message: messageOf(cause) };
  }
  output.end(ended);
};
