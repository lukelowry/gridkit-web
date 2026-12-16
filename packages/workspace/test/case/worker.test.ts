import { expect, it, vi } from 'vitest';
import { formats } from 'gridkit-adapter';
import { testModels } from '../../../solver/test/models.js';
import fixture from '../../../solver/test/small.case.json';
import { openTestCase } from '../cases.js';

it('checks the case once per model revision and sends a dialog only its own issues', async () => {
  const check = vi.spyOn(formats.reader, 'caseIssues').mockImplementation(document => [
    { field: 'id', message: 'Missing', ref: document.rows('buses')[0]!.ref },
    { field: 'name', message: 'Missing', ref: null },
  ]);
  const opened = await openTestCase(fixture);
  try {
    expect(check).not.toHaveBeenCalled();
    const id = opened.document.rows('buses')[0]!.ref.id;
    expect(await opened.ask('issues', { id })).toMatchObject([{ field: 'id', ref: { id } }]);
    expect(await opened.ask('issues', { id: 'unknown' })).toEqual([]);
    expect(await opened.ask('issues', {})).toHaveLength(2);
    expect(check).toHaveBeenCalledTimes(1);
    const updated = await opened.withModels(testModels);
    await expect(opened.ask('issues', {})).rejects.toMatchObject({ name: 'AbortError' });
    expect(await updated.ask('issues', { id })).toHaveLength(1);
    expect(check).toHaveBeenCalledTimes(2);
  } finally {
    check.mockRestore();
    opened.close();
  }
});
