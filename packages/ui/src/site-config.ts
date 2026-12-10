import type { SolverSettings } from '@gridkit/solver/settings';
import type { RendererSettings } from './preferences/renderer.js';

export interface Config {
  readonly solver: SolverSettings;
  readonly library: string;
  readonly renderer?: RendererSettings;
}
