import { testModels } from '../../formats/test/models.js';

// Small solver double for case and UI tests. Engine smoke tests use the complete manifest from each image.
export const testDigest = 'a'.repeat(64);
export const testInfo = { engine: { GridKit: 'test' }, models: [...testModels] };
export const testSolver = { engine: testInfo.engine, revision: testDigest, models: testModels };
