import assert from 'node:assert/strict';
import test from 'node:test';
import { orderRules, scheduleRules } from '../src/sim/engine';
import { defaultRules } from '../src/sim/rules';
import type { Rule } from '../src/sim/types';

const rule = (id: string, after?: string[]): Rule => ({
  id, after, phase: 'experience', direction: 'people-to-people', description: '', run: () => [],
});

test('eight thousand dependent rules compile in deterministic order without using the JS call stack', () => {
  const name = (i: number) => `probe.${String(i).padStart(4, '0')}`;
  const chain = Array.from({ length: 8000 }, (_, i) => rule(name(i), i === 7999 ? [] : [name(i + 1)]));
  const ids = orderRules(chain).map(item => item.id);
  assert.deepEqual(ids, [...chain].reverse().map(item => item.id));
  assert.deepEqual(orderRules([...chain].reverse()).map(item => item.id), ids);
});

test('compiled default schedule is reused and changes to a mutable extension are seen on the next step', () => {
  assert.equal(scheduleRules(defaultRules), scheduleRules(defaultRules));
  const custom = [rule('a'), rule('b')];
  assert.equal(scheduleRules(custom).length, 1);
  custom[1].phase = 'events';
  assert.deepEqual(scheduleRules(custom).map(entry => entry.phase), ['experience', 'events']);
  assert.throws(() => orderRules([{ ...custom[0], phase: 'missing' } as unknown as Rule]), /Unknown phase/);
});
