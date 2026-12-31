import { targetKey, targetOf } from 'formats';
import { expect, it } from 'vitest';
import fixture from 'formats/test/small.case.json';
import { openTestCase } from '../test/case.js';
import { Views } from './views.svelte.js';

it('lists the plain buses first, and turns to the class of what is selected', async () => {
  const opened = await openTestCase(), views = new Views(opened);
  const [north] = opened.document.rows('buses'), [line] = opened.document.rows('devices');
  expect([views.table, views.target]).toEqual(['parameters', { collection: 'buses', class: 'Bus' }]);
  views.select(north!.ref);
  expect(views.entry?.label).toBe('1');
  views.select(line!.ref);
  expect([views.table, views.tableClass]).toEqual(['parameters', targetKey(targetOf(line!))]);
  views.query = 'nothing holds this';
  views.reveal('state', north!.ref);
  expect([views.table, views.query, views.selected]).toEqual(['state', '', north!.ref]);
  views.tableClass = '';
  views.reveal('state', line!.ref);
  expect(views.tableClass).toBe(targetKey(targetOf(line!)));
  views.select({ collection: 'buses', id: 'gone' });
  expect(views.selected).toBeNull();
  expect(new Views(await openTestCase({ ...fixture, buses: [], devices: [], signals: [] })).tableClass).toBe('');
});

it('lets go of what is hovered only for the view that hovered it', async () => {
  const opened = await openTestCase(), views = new Views(opened), [north] = opened.document.rows('buses');
  views.hover('network', north!.ref);
  views.hover('plot', null);
  expect(views.hovered).toEqual(north!.ref);
  views.hover('network', null);
  expect(views.hovered).toBeNull();
});
