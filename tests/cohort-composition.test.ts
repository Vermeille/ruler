import test from 'node:test';
import assert from 'node:assert/strict';
import { step } from '../src/sim/engine';
import { createGame } from '../src/sim/world';
import { deserialize, serialize } from '../src/sim/save';
import { traceStep } from '../src/sim/trace';
import type { Effect, PopulationStateField, Rule } from '../src/sim/types';

function fixture() {
  const game = createGame('cohort-composition', 12, 12);
  const from = game.model.cells.find(cell => game.model.neighbors[cell.id].length >= 2)!;
  const to = game.model.neighbors[from.id][0];
  const group = game.model.populationGroups[from.id].find(g => g.lifeStage === 'adult')!;
  group.health = 0.9;
  group.wealth = 20;
  function rule(id: string, effect: Effect): Rule {
    return { id, phase: 'experience', direction: 'mapxel-to-people', description: id, run: () => [effect] };
  }
  function state(id: string, field: PopulationStateField, change: number, amount = group.count) {
    return rule(id, { kind: 'population-state', cell: from.id, group: group.id, amount, change: { [field]: change },
      evidence: { cells: [from.id], title: id, detail: id } });
  }
  return { game, from, to, group, state, rule };
}
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, `${a} vs ${b}`);

test('one population experiences all simultaneous whole-cohort rules and clamps their sum once', () => {
  const { game, group, from, state } = fixture();
  const rules = [state('clinic.care', 'health', 0.3), state('work.exposure', 'health', -0.25), state('household.cost', 'wealth', -2)];
  const result = step(game, rules);
  const residents = result.model.populationGroups[from.id].find(g => g.id === group.id)!;
  assert.ok(residents, 'a whole-group exposure must preserve the identity of this group');
  close(residents.health, 0.95);
  close(residents.wealth, 18);
  close(residents.count, group.count);
  assert.equal(result.model.nextPopulationGroupId, game.model.nextPopulationGroupId);
  assert.deepEqual(result, step(game, [...rules].reverse()));
  assert.deepEqual(result, traceStep(game, rules).result);
});

test('movers, stayers and a treated subset all retain their common exposure', () => {
  const { game, group, from, to, state, rule } = fixture();
  const result = step(game, [
    state('air.exposure', 'health', -0.2),
    state('clinic.treatment', 'health', 0.25, group.count / 4),
    rule('workers.move', { kind: 'population-transfer', from: from.id, to, group: group.id, amount: group.count / 4 }),
  ]);
  const stay = result.model.populationGroups[from.id].find(g => g.id === group.id)!;
  const moved = result.model.populationGroups[to].find(g => g.id >= game.model.nextPopulationGroupId)!;
  const treated = result.model.populationGroups[from.id].find(g => g.id >= game.model.nextPopulationGroupId)!;
  close(stay.count, group.count / 2);
  close(stay.health, 0.7);
  close(moved.count, group.count / 4);
  close(moved.health, 0.7);
  close(treated.count, group.count / 4);
  close(treated.health, 0.95);
});

test('two thousand independent registered rules compose on the same people without creating more groups', () => {
  const { game, group, from, rule } = fixture();
  const rules = Array.from({ length: 2048 }, (_, i) => rule('scale.' + i, {
    kind: 'population-state', cell: from.id, group: group.id, amount: group.count, change: { wealth: 1 / 2048 },
  }));
  const result = step(game, rules);
  const actual = result.model.populationGroups[from.id].find(g => g.id === group.id);
  assert.ok(actual, 'group identity must survive all 2048 rules');
  close(actual.wealth, group.wealth + 1);
  assert.equal(result.model.nextPopulationGroupId, game.model.nextPopulationGroupId);
});

test('a later observation sees both independent causes of health, including after reload', () => {
  const { game, from, group, state } = fixture();
  const observer: Rule = { id: 'later.clinic', phase: 'behavior', direction: 'people-to-people', description: 'Read measured health.',
    run: ({ model }) => {
      const current = model.populationGroups[from.id].find(g => g.id === group.id)!;
      return [{ kind: 'population-state', cell: from.id, group: group.id, amount: current.count, change: { wellbeing: 0.01 },
        evidence: { title: 'Observed health', detail: 'Health after treatment and exposure', cells: [from.id],
          reads: [{ cell: from.id, group: group.id, field: 'health', label: 'Health' }] } }];
    } };
  const result = step(game, [state('care', 'health', 0.11), state('exposure', 'health', -0.15)]);
  const observed = step(deserialize(serialize(result)), [observer]);
  const consequence = observed.causes.find(c => c.title === 'Observed health')!;
  assert.deepEqual(new Set(consequence.parents.map(id => observed.causes.find(c => c.id === id)?.rule)), new Set(['care', 'exposure']));
});

test('a group inherits measured savings when it splits and contributes its own history when it merges', () => {
  const { game, from, group, state } = fixture();
  const original = step(game, [state('measured.savings', 'wealth', -2)]);
  const treatment = state('clinic.first', 'health', -0.18, group.count / 2);
  const split = step(original, [treatment]);
  const child = split.model.populationGroups[from.id].find(item => item.id >= original.model.nextPopulationGroupId)!;
  assert.equal(split.provenance[`group:${child.id}:wealth`], original.causes[0].id);
  const current = split.model.populationGroups[from.id].find(item => item.id === group.id)!;
  const normalize: Rule = { id: 'clinic.followup', phase: 'experience', direction: 'mapxel-to-people', description: 'Both halves recover through separate visits.',
    run: () => [current, child].map(resident => ({
      kind: 'population-state', cell: from.id, group: resident.id, amount: resident.count, change: { health: 0.95 - resident.health },
      evidence: { cells: [from.id], title: `Visit for group ${resident.id}`, detail: 'Health measured at the visit.',
        reads: [{ cell: from.id, group: resident.id, field: 'wealth', label: 'Household reserves' }] },
    })) };
  const merge: Rule = { id: 'fixture.review', phase: 'adaptation', direction: 'people-to-people', description: 'Retain the original employment status.',
    run: () => [{ kind: 'population-transition', cell: from.id, group: child.id, amount: child.count, transition: { employed: child.employed } }] };
  const recovered = step(split, [normalize, merge]);
  const visits = recovered.causes.filter(cause => cause.rule === normalize.id);
  assert.equal(visits.length, 2);
  assert.ok(visits.every(cause => cause.parents.includes(original.causes[0].id)));
  assert.ok(!recovered.model.populationGroups[from.id].some(item => item.id === child.id));
  assert.deepEqual(new Set(recovered.provenance[`group:${group.id}:health`]), new Set(visits.map(cause => cause.id)));
  assert.deepEqual(deserialize(serialize(recovered)), recovered);
});
