// The drive-end fault prompt (faultprompt.js): which faults it offers, and when the car counts as parked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pendingFaults, parked } from '../../faultprompt.js';

test('offers only automatic faults not yet sent or put off, oldest first, and only when faults are on', () => {
  const bookmarks = [
    { id: 'new', auto: true }, { id: 'manual', auto: false }, { id: 'sent', auto: true, issue: { number: 1 } },
    { id: 'later', auto: true, dismissed: true }, { id: 'queued', auto: true, queued: 'x' }, { id: 'old', auto: true },
  ];
  assert.deepEqual(pendingFaults({ faultsOn: true, bookmarks }).map(b => b.id), ['old', 'new']);
  assert.deepEqual(pendingFaults({ faultsOn: false, bookmarks }), []);
  assert.deepEqual(pendingFaults(null), []);
});

test('parked: Park and standing, from the comma or the car', () => {
  assert.equal(parked({ op: { carState: { gear: 'park', vEgo: 0 } } }), true);
  assert.equal(parked({ op: { carState: { gear: 'drive', vEgo: 0 } } }), false);
  assert.equal(parked({ op: { carState: { gear: 'park', vEgo: 3 } } }), false);
  assert.equal(parked({ op: {}, fisker: { vehicle: { gear: 'gear_P', speedKph: 0 } } }), true);
  assert.equal(parked(null), false);
});
