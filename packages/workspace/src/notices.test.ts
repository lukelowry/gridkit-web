import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { Notices } from './notices.svelte.js';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** What the status says once each announcement has settled. */
async function said(notices: Notices) {
  for (let i = 0; i < 3; i++) await tick();
  return notices.announcement.text;
}

it('says a step at once, and a held key only where it comes to rest', async () => {
  const notices = new Notices();
  notices.step('Bus 1');
  expect(await said(notices)).toBe('Bus 1');
  for (const text of ['Bus 2', 'Bus 3', 'Bus 4']) { vi.advanceTimersByTime(30); notices.step(text); }
  expect(await said(notices)).toBe('Bus 1');
  vi.advanceTimersByTime(249);
  expect(await said(notices)).toBe('Bus 1');
  vi.advanceTimersByTime(1);
  expect(await said(notices)).toBe('Bus 4');
  // Rested: the next step is said at once.
  vi.advanceTimersByTime(250);
  notices.step('Bus 5');
  expect(await said(notices)).toBe('Bus 5');
});

it('takes back a step still waiting when stepping ends', async () => {
  const notices = new Notices();
  notices.step('Bus 1');
  vi.advanceTimersByTime(30);
  notices.step('Bus 2');
  notices.step('');
  vi.advanceTimersByTime(1000);
  expect(await said(notices)).toBe('Bus 1');
  notices.step('Bus 3');
  expect(await said(notices)).toBe('Bus 3');
});
