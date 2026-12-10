import test from 'node:test';
import assert from 'node:assert/strict';
import { step } from '../src/sim/engine';
import { traceMonth, traceStep } from '../src/sim/trace';
import { PHASES } from '../src/sim/types';
import { rulesFor } from '../src/sim/rules';
import { createGame } from '../src/sim/world';

test('traceStep is exactly equivalent to the production step', () => {
  const game = createGame('trace-equivalence', 12, 12, 6);
  const before = structuredClone(game);
  const trace = traceStep(game);
  const next = step(game);

  assert.deepEqual(trace.result, next);
  assert.deepEqual(game, before);
  const active = new Set(rulesFor(game.model).map(rule => rule.phase));
  assert.deepEqual(trace.phases.map(phase => phase.phase), PHASES.filter(phase => active.has(phase)));
});

test('phase traces form a continuous sequence of immutable snapshots', () => {
  const trace = traceStep(createGame('trace-continuity', 12, 12, 6));

  assert.equal(trace.phases[0].before.tick, 1);
  assert.ok(trace.phases.every(phase => phase.rules.length > 0));
  assert.ok(trace.phases.some(phase => phase.rules.some(rule => rule.effects.length > 0)));

  for (let index = 1; index < trace.phases.length; index += 1) {
    assert.deepEqual(trace.phases[index].before, trace.phases[index - 1].after);
  }
});

test('closing a phase preview midway leaves the original game and a subsequent replay intact', () => {
  const game = createGame('close-inspector', 12, 12, 6);
  const opening = structuredClone(game);
  const preview = traceMonth(game);
  for (let i = 0; i < 5; i++) assert.equal(preview.next().done, false);
  preview.return(game);
  assert.deepEqual(game, opening);
  assert.deepEqual(traceStep(game).result, step(opening));
});
