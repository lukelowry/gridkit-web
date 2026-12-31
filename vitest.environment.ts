import type { Environment } from 'vitest/runtime';

/**
 * Node, with each module built as the browser's is: Svelte's own runtime, where state is tracked and effects run, and files beside a
 * module found from the page.
 */
export default <Environment>{
  name: 'client', viteEnvironment: 'client',
  setup(global) {
    global.self = { location: new URL('http://localhost/') };
    return { teardown() { delete global.self; } };
  },
};
