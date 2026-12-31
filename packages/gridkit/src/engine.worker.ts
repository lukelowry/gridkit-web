import type { Timing } from 'formats';
import { Output } from './output.js';
import type { EngineRun, EngineSaid } from './engine.js';
import { paths } from './placed.js';

/** The parts of GridKit's Emscripten module a run uses. */
interface Module {
  FS: {
    mkdir(path: string): void;
    writeFile(path: string, data: string | Uint8Array, options?: { canOwn: boolean }): void;
    makedev(major: number, minor: number): number;
    registerDevice(device: number, operations: { write(stream: unknown, bytes: Int8Array, offset: number, length: number): number }): void;
    mkdev(path: string, device: number): void;
  };
  callMain(args: string[]): number;
}
type CreateModule = (options: {
  quit(status: number, cause: unknown): never;
  print(text: string): void;
  printErr(text: string): void;
  instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void): object;
}) => Promise<Module>;

const log: string[] = [];
const post = (said: EngineSaid, transfer: Transferable[] = []) => self.postMessage(said, { transfer });
/** GridKit's timing summary, as it logs it: one record. */
const timed = /^\[SUMMARY\] Timing (\{.*\})$/;
const print = (coloured: string) => {
  const text = coloured.replace(/\x1b\[[0-9;]*m/g, ''), record = timed.exec(text)?.[1];
  log.push(text);
  post({ kind: 'log', text });
  if (record) post({ kind: 'timing', timing: JSON.parse(record) as Timing });
};
/** The first error GridKit logged, without its tags and source location. */
const reason = () => log.find(line => line.startsWith('[ERROR]'))?.replace(/^(\[[^\]]*\])+\s*(DynamicSimulation failed: (\[[^\]]*\] )?)?/, '');

// One run, which holds this worker until GridKit returns.
self.onmessage = async ({ data: { address, wasm, solver, files } }: MessageEvent<EngineRun>) => {
  const output = new Output(post);
  try {
    const { default: create } = await import(/* @vite-ignore */ address) as { default: CreateModule };
    const module = await create({
      // quit hands control back here, where Node would end the process.
      quit: (_status, cause) => { throw cause; }, print, printErr: print,
      instantiateWasm: (imports, done) => { done(new WebAssembly.Instance(wasm, imports)); return {}; },
    });
    post({ kind: 'loaded' });
    const { FS } = module, ida: Uint8Array<ArrayBuffer>[] = [];
    /** What GridKit writes to `path` goes to `write` instead, as it is written. */
    const sink = (path: string, minor: number, write: (bytes: Uint8Array) => void) => {
      const device = FS.makedev(64, minor);
      FS.registerDevice(device, { write: (_stream, bytes, offset, length) => {
        write(new Uint8Array(bytes.buffer, bytes.byteOffset + offset, length));
        return length;
      } });
      FS.mkdev(path, device);
    };
    FS.mkdir('/run');
    FS.mkdir(paths.files);
    // The file system keeps each file's bytes as read, rather than a copy of them.
    for (const [name, file] of Object.entries(files)) FS.writeFile(`${paths.files}/${name}`, new Uint8Array(await file.arrayBuffer()), { canOwn: true });
    FS.writeFile(paths.solver, JSON.stringify(solver));
    sink(paths.output, 0, bytes => output.write(bytes));
    // GridKit writes over the bytes it lends, so each part is copied.
    sink(paths.ida, 1, bytes => ida.push(bytes.slice()));
    const status = module.callMain([paths.solver]);
    if (ida.length) post({ kind: 'ida', file: new Blob(ida, { type: 'application/json' }) });
    output.end(status ? { code: 'simulation', message: reason() || `DynamicSimulation exited with code ${status}.` } : undefined);
  } catch (cause) {
    output.end({ code: 'simulation', message: cause instanceof Error ? cause.message : String(cause) });
  }
};
