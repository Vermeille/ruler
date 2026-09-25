import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/world';
import { step } from '../src/sim/engine';
import { defaultRules, eventRule } from '../src/sim/rules';
import { summarize } from '../src/sim/math';
import type { Game, Rule } from '../src/sim/types';

test('crossing a deterministic water-stress threshold records data without simulating a drought', () => {
  const base = createGame('water-stress-alert', 12, 12, 3);
  const cell = base.model.cells.find(candidate => candidate.biome !== 'water')!;
  cell.waterStress = .65;
  const initialFood = cell.food;
  const alerted = step(base, [eventRule]);
  const cause = alerted.causes.find(candidate => candidate.event?.property === 'environment.waterStress');

  assert.deepEqual(cause?.event, {
    place: cell.name,
    property: 'environment.waterStress',
    value: .65,
    level: 'CRITICAL',
    message: `Water stress in ${cell.name} is above 60% (65% measured).`,
  });
  assert.equal(alerted.model.cells[cell.id].waterStress, .65);
  assert.equal(alerted.model.cells[cell.id].food, initialFood);

  const repeated = step(alerted, [eventRule]);
  assert.equal(repeated.causes.filter(candidate => candidate.event?.property === 'environment.waterStress').length, 1,
    'a persistent condition is not recorded again before the repeat interval');
});

test('sustained regional drought cuts harvests and reaches resident health and wellbeing', () => {
  const regular = defaultRules;
  const weather: Rule = {
    id: 'scenario.sustained-drought',
    direction: 'mapxel-to-mapxel',
    phase: 'events',
    description: 'An exogenous regional dry period',
    run({ model }) {
      return model.cells.filter(c => c.biome !== 'water' && c.region === 1)
        .map(c => ({ kind: 'delta' as const, cell: c.id, field: 'waterStress' as const, amount: .8 - c.waterStress }));
    },
  };
  const run = (seed: string, dry: boolean): Game => {
    let game = createGame(seed, 12, 12, 48);
    const active = [...regular, ...(dry ? [weather] : [])];
    for (let month = 0; month < 48; month++) game = step(game, active);
    return game;
  };

  for (const seed of ['alder-42', 'marlow']) {
    const baseline = run(seed, false);
    const dry = run(seed, true);
    const ids = baseline.model.cells.filter(c => c.biome !== 'water' && c.region === 1).map(c => c.id);
    const harvest = (game: Game) => ids.reduce((total, id) => total + game.model.cells[id].foodMade, 0);
    const before = summarize(baseline.model, ids);
    const after = summarize(dry.model, ids);

    assert.ok(ids.every(id => dry.model.cells[id].waterStress > .79), `${seed}: affected mapxels stay dry`);
    assert.ok(harvest(dry) < harvest(baseline) * .7, `${seed}: local harvest contracts materially`);
    assert.ok(after.foodSecurity < before.foodSecurity - .05, `${seed}: less locally produced food reaches residents`);
    assert.ok(after.health < before.health - .02, `${seed}: sustained deprivation harms health`);
    assert.ok(after.happiness < before.happiness - .02, `${seed}: lived hardship reaches wellbeing`);
  }
});
