import { createContext } from 'svelte';
import type { CaseSession, Workspace } from 'workspace';

/** The workspace the page shows, as each component under the Launcher reads it. */
export const [getWorkspace, setWorkspace] = createContext<Workspace>();

/** Case views mount for the lifetime of one session. */
export function getSession(): CaseSession {
  const session = getWorkspace().session;
  if (!session) throw new Error('No case session.');
  return session;
}
