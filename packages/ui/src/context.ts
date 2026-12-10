import { createContext } from 'svelte';
import type { CaseSession, Workspace } from '@gridkit/workspace';

/** The workspace the page shows, as each component under the Launcher reads it. */
export const [getWorkspace, setWorkspace] = createContext<Workspace>();

/** The workspace's case session, for the views that show a case: they mount only once it exists, and it stays. */
export function getSession(): CaseSession {
  const session = getWorkspace().session;
  if (!session) throw new Error('No case session.');
  return session;
}
