import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { PATROL_COST_PER_HOUR } from '../src/sim/patrols';
import { enact } from '../src/sim/policy';
import { localTheftsRule, observedSafetyRule, theftAttemptsRule } from '../src/sim/population/crime';
import { safetyWellbeingRule } from '../src/sim/population/experience';
import { fiscalRule } from '../src/sim/rules';
import { deserialize, serialize } from '../src/sim/save';
import type { Game, Rule } from '../src/sim/types';
import { crowns, people } from '../src/sim/units';
import { createGame } from '../src/sim/world';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
const policing = (game: Game, amount: number) => enact(game, { type: 'spending', service: 'police', amount });
const totalHours = (game: Game) => game.model.cells.reduce((sum, cell) => sum + cell.patrolHours, 0);

function towns(residents: number) {
  const game = createGame('patrol-accounts', 12, 12, 12, 'foundations');
  const town = game.model.cells.find(cell => cell.population > 0)!;
  const groups = game.model.populationGroups[town.id];
  for (const group of groups) {
    group.count = group.count / town.population * residents;
    group.wealth = 0;
  }
  town.population = people(residents);
  town.crime = 0.11;
  const population = game.model.cells.reduce((sum, cell) => sum + cell.population, 0);
  game.model.treasury = crowns(population);
  return { game, id: town.id, population };
}

test('patrol officer-hours come from actual payroll and compete for the same public crowns', () => {
  const { game, id, population } = towns(1_000);
  const high = policing(game, 1), low = policing(game, 0);
  const bill: Rule = { id: 'fixture.other-public-bill', direction: 'mapxel-to-mapxel', phase: 'fiscal', description: 'Simultaneous public expense.',
    run: () => [{ kind: 'transfer', resource: 'cash', from: 'treasury', to: 'external', amount: crowns(population) }] };
  const full = step(high, [fiscalRule]), half = step(high, [fiscalRule, bill]), off = step(low, [fiscalRule]);
  near(full.model.cells[id].patrolHours, 2_000);
  near(half.model.cells[id].patrolHours, 1_000);
  near(totalHours(full) * PATROL_COST_PER_HOUR, off.model.treasury - full.model.treasury);
  near(totalHours(half) * PATROL_COST_PER_HOUR, population / 2);
  near(totalHours(off), 0);
  high.model.treasury = crowns(0);
  near(totalHours(step(high, [fiscalRule])), 0);
  assert.ok(half.causes.some(cause => cause.cells.includes(id) && /paid ₡360.00 in wages for 1000.00 officer-hours/.test(cause.detail)));
});

test('intercepting a real theft changes the same month’s safety and residents’ wellbeing', () => {
  const { game, id } = towns(1_000);
  const rules = [fiscalRule, theftAttemptsRule, localTheftsRule, observedSafetyRule, safetyWellbeingRule];
  const off = step(policing(game, 0), rules), on = step(policing(game, 1), rules);
  const a = off.model.cells[id], b = on.model.cells[id];
  assert.equal(b.theftAttempts, a.theftAttempts);
  assert.equal(a.theftsPrevented, 0);
  assert.ok(b.theftsPrevented > 0 && b.theftsPrevented <= b.theftAttempts);
  assert.ok(b.crime < a.crime);
  assert.ok(on.model.populationGroups[id][0].wellbeing > off.model.populationGroups[id][0].wellbeing);
  const payroll = on.causes.find(cause => cause.cells.includes(id) && cause.rule === fiscalRule.id && /officer-hours/.test(cause.detail))!;
  const facts = on.causes.find(cause => cause.rule === localTheftsRule.id && cause.cells.includes(id))!;
  const safety = on.causes.find(cause => cause.rule === observedSafetyRule.id && cause.cells.includes(id))!;
  assert.ok(facts.parents.includes(payroll.id));
  assert.ok(safety.parents.includes(facts.id));
  assert.deepEqual(deserialize(serialize(on)), on);
});

test('a quiet month in a small town has the same safety response with or without paid officers', () => {
  const { game, id } = towns(20);
  const quiet: Rule = { ...theftAttemptsRule, run: context => theftAttemptsRule.run({ ...context, random: () => 0.99999 }) };
  const rules = [fiscalRule, quiet, localTheftsRule, observedSafetyRule, safetyWellbeingRule];
  const off = step(policing(game, 0), rules), on = step(policing(game, 1), rules);
  assert.equal(on.model.cells[id].theftAttempts, 0);
  assert.equal(on.model.cells[id].theftsPrevented, 0);
  near(on.model.cells[id].patrolHours, 40);
  assert.equal(on.model.cells[id].crime, off.model.cells[id].crime);
  assert.equal(on.model.populationGroups[id][0].wellbeing, off.model.populationGroups[id][0].wellbeing);
});

test('past unobserved patrols are identified in old saves; newly settled months have observed counts', () => {
  const { game } = towns(200);
  const after = step(game, []);
  const old = JSON.parse(serialize(after));
  for (const cell of old.model.cells) {
    for (const field of ['patrolHours', 'theftAttempts', 'theftsPrevented']) delete cell[field];
  }
  const imported = deserialize(JSON.stringify(old));
  assert.equal(imported.model.patrolReportKnown, false);
  assert.notEqual(step(imported, []).model.patrolReportKnown, false);
  const invalid = JSON.parse(serialize(after));
  invalid.model.cells.find((cell: { population: number }) => cell.population > 0).theftsPrevented = 1;
  assert.throws(() => deserialize(JSON.stringify(invalid)), /corrupted/);
});
