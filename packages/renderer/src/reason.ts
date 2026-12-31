import type { LatkitError } from 'latkit';
import { errorMessage } from 'ui';

/** Why `cause` failed, as a sentence: latkit's reason alone, where its message begins with the kind of failure and where it lies. */
export function reasonOf(cause: unknown, fallback?: string) {
  const reason = (cause as Partial<LatkitError> | null)?.reason;
  return reason ? reason.charAt(0).toUpperCase() + reason.slice(1) + (/[.!?]$/.test(reason) ? '' : '.') : errorMessage(cause, fallback);
}
