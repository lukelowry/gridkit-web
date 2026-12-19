import type { Environment } from 'vitest/runtime';

/** Node, with each module built as the browser's is: Svelte's own runtime, where state is tracked and effects run. */
export default <Environment>{ name: 'client', viteEnvironment: 'client', setup: () => ({ teardown() {} }) };
