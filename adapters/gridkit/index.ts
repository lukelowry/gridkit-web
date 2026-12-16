import type { Formats, Solver } from 'solver';
import { GridKitCaseReader } from './src/model/reader.js';
import { GridKitStudy } from './src/study/study.js';

export const formats: Formats = { reader: new GridKitCaseReader(), study: new GridKitStudy() };

export async function wasm(module: string, signal: AbortSignal): Promise<Solver | null> {
  const { connect } = await import('./src/wasm/index.js');
  return connect({ module }, signal);
}
