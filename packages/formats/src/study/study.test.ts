import { testDocument } from '../../test/inputs.js';
import { network } from '../network.js';
import { parseCase } from '../../test/compile.js';
import { describe, expect, it } from 'vitest';
import { branch } from 'formats';
import ieee39 from '../../../../library/cases/IEEE39/IEEE39.case.json';
import wecc240 from '../../../../library/cases/WECC240/WECC240.case.json';
import { actionTime, checkEvents, defaultStudy, editableEvent, faultable, studyIssues, studyTargets, withEvent, withOnlyEvent } from './study.js';

it('schedules an action at 1 s, or two steps in where steps are longer, never past half the run', () => {
  expect(actionTime(defaultStudy())).toBe(1);
  expect(actionTime({ ...defaultStudy(), tmax: 1 })).toBe(0.5);
  expect(actionTime({ tmax: 100, dt_monitor: 5 })).toBe(10);
  expect(actionTime({ tmax: 100, dt_monitor: 0.1, dt_fixed: 2 })).toBe(4);
});

describe.each([ieee39, wecc240])('$header.case_name study settings', fixture => {
  const document = testDocument(network, parseCase(JSON.stringify(fixture)));
  const targets = studyTargets(document);
  it('schedules a matched bus fault without changing the source study or case', () => {
    const original = defaultStudy(), bus = document.rows('buses').find(faultable)!;
    const next = withEvent(original, 'fault_on', bus);
    expect(original.events).toEqual([]);
    expect(next.events).toEqual([
      {type:'fault_on',time:1,bus:bus.value.number,R:0,X:0.01},
      {type:'fault_off',time:1.15,bus:bus.value.number},
    ]);
    expect(checkEvents(next, targets).issues).toEqual([]);
    const event = next.events[0];
    if (!editableEvent(event)) throw new Error('Missing fault');
    event.time = 20;
    expect(checkEvents(next, targets).issues).toContainEqual({ path: ['events', 0, 'time'], message: 'Time exceeds the simulation duration.' });
  });
  it('uses native line IDs and rejects nonexistent or unsupported targets', () => {
    const line = document.rows('devices').find(branch.matches)!;
    const next = withEvent(defaultStudy(), 'out_of_service', line);
    expect(next.events![0]).toMatchObject({device:line.value.id,type:'out_of_service'});
    expect(checkEvents(next, targets).issues).toEqual([]);
    next.events = [{type:'fault_on',bus:987654321,time:1,R:0,X:0}];
    expect(checkEvents(next, targets).issues).toEqual([
      { path: ['events', 0, 'target'], message: 'Choose an existing bus that supports faults.' },
      { path: ['events', 0, 'impedance'], message: 'Resistance and reactance cannot both be zero.' },
    ]);
  });
});

it('takes settings in range, and fixed stepping only at the orders it supports', () => {
  const value = {...defaultStudy(),rel_tol:1e-7,abs_tol:1e-9,dt_fixed:0,max_steps:0,max_order:5,consistent_ic_type:'ya_ydp' as const};
  expect(studyIssues(value)).toEqual([]);
  expect(studyIssues({...value,rel_tol:0})).not.toEqual([]);
  expect(studyIssues({...value,dt_fixed:0.001})).toContainEqual({ path: ['max_order'], message: 'Fixed stepping supports a maximum order of 2 in this engine.' });
});
it('refuses the settings GridKit cannot read: no duration, another kind of value, a part of a step or an order IDA lacks', () => {
  const { tmax: _, ...timeless } = defaultStudy();
  expect(studyIssues(timeless)).toEqual([{ path: ['tmax'], message: 'Enter a duration.' }]);
  expect(studyIssues({ ...defaultStudy(), tmax: 'ten' })).toEqual([{ path: ['tmax'], message: 'Enter a number.' }]);
  expect(studyIssues({ ...defaultStudy(), max_steps: 10.5 })).toEqual([{ path: ['max_steps'], message: 'Use a whole number.' }]);
  expect(studyIssues({ ...defaultStudy(), max_steps: -1 })).toEqual([]);
  for (const max_order of [0, 9]) expect(studyIssues({ ...defaultStudy(), max_order }))
    .toEqual([{ path: ['max_order'], message: 'Use a value from 1 to 5.' }]);
  expect(studyIssues({ ...defaultStudy(), max_order: 2.5 })).toEqual([{ path: ['max_order'], message: 'Use a whole number.' }]);
  expect(studyIssues({ ...defaultStudy(), dt_fixed: -1 })).toEqual([{ path: ['dt_fixed'], message: 'Use 0 or more.' }]);
  expect(studyIssues({ ...defaultStudy(), consistent_ic_type: 1 })).toEqual([{ path: ['consistent_ic_type'], message: 'Use ya_ydp or y.' }]);
  // Settings and names this format does not give are the solver's to read.
  expect(studyIssues({ ...defaultStudy(), consistent_ic_type: 'later', future: { flags: [0] } })).toEqual([]);
});
it('refuses the events GridKit cannot read: one without a time, its target or a fault\'s impedance', () => {
  const targets = { buses: new Map([[1, 'b0']]), branches: new Map([['line', 'd0']]) };
  const issues = (...events: unknown[]) => checkEvents({ ...defaultStudy(), events }, targets).issues;
  expect(issues({ type: 'fault_on', time: 1, bus: 1, R: 0, X: 0.01 }, { type: 'out_of_service', time: 2, device: 'line' })).toEqual([]);
  expect(issues({ type: 'fault_off', bus: 1 })).toEqual([{ path: ['events', 0, 'time'], message: 'Enter a time.' }]);
  expect(issues({ type: 'fault_on', time: 1, bus: 1, R: 0 })).toEqual([{ path: ['events', 0, 'X'], message: 'Enter a number.' }]);
  expect(issues({ type: 'fault_off', time: 1 })).toEqual([{ path: ['events', 0, 'target'], message: 'Choose an existing bus that supports faults.' }]);
  // An event of another type is the solver's to read, wherever it stands in the order.
  expect(issues({ type: 'fault_off', time: 5, bus: 1 }, { type: 'custom' }, null, { type: 'custom', time: 1 })).toEqual([]);
});
it('preserves unknown settings and existing event order when scheduling a fault', () => {
  const bus = testDocument(network, parseCase(JSON.stringify(ieee39))).rows('buses').find(faultable)!;
  const original = { future: { flags: [0] }, events: [null, { type: 'custom', time: 2, state: { v: 1 } }] };
  const next = withEvent(original, 'fault_on', bus);
  expect(next.events).toEqual([null, expect.objectContaining({ type: 'fault_on' }),
    expect.objectContaining({ type: 'fault_off' }), original.events[1]]);
  expect(original.events).toHaveLength(2);
  expect(next).toMatchObject({ future: original.future });
});
it('replaces every scheduled event, known or not, with one action and keeps the other settings', () => {
  const document = testDocument(network, parseCase(JSON.stringify(ieee39)));
  const [first, second] = document.rows('buses').filter(faultable), line = document.rows('devices').find(branch.matches)!;
  const original = { tmax: 10, future: { flags: [0] }, events: [null, { type: 'custom', time: 2, state: { v: 1 } }] };
  const fault = withOnlyEvent(original, 'fault_on', first!);
  expect(fault).toEqual({ tmax: 10, future: original.future, events: [
    { type: 'fault_on', time: 1, bus: first!.value.number, R: 0, X: 0.01 }, { type: 'fault_off', time: 1.15, bus: first!.value.number }] });
  expect(original.events).toHaveLength(2);
  // A second fault replaces the first rather than joining it.
  expect(withOnlyEvent(fault, 'fault_on', second!).events).toEqual([expect.objectContaining({ type: 'fault_on', bus: second!.value.number }),
    expect.objectContaining({ type: 'fault_off', bus: second!.value.number })]);
  expect(withOnlyEvent(fault, 'out_of_service', line).events).toEqual([{ type: 'out_of_service', time: 1, device: line.value.id }]);
  expect(withOnlyEvent({ events: 'edited by hand' }, 'out_of_service', line).events).toHaveLength(1);
});
