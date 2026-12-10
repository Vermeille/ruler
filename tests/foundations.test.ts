import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { enact } from '../src/sim/policy';
import { rulesFor } from '../src/sim/rules';
import { deserialize, serialize } from '../src/sim/save';
import { traceStep } from '../src/sim/trace';
import { createGame, createMandate } from '../src/sim/world';
import { inspectTile } from '../src/ui/tile-inspection';
import { analyzeRuleInfluence } from '../src/dev/rule-influence';

test('a first visit opens a farm and market economy that remains so through a year of work and migration', () => {
  let game = createMandate('alder-42', 'foundations');
  assert.equal(game.model.society, 'foundations');
  assert.equal(game.model.mandate, 12);
  assert.equal(game.model.treasury, game.initial.population * game.model.policy.spending.police);
  assert.deepEqual(Object.entries(game.model.policy.spending).filter(([, rate]) => rate > 0).map(([name]) => name), ['police']);
  const firstPopulation = game.initial.population;
  for (let month = 0; month <= 12; month++) {
    const jobs = new Set(game.model.populationGroups.flat().map(group => group.occupation).filter(Boolean));
    assert.deepEqual(jobs, new Set(['agriculture', 'services']));
    assert.equal(game.model.diaspora, 0);
    assert.equal(game.model.debt, 0);
    assert.ok(game.model.cells.every(cell => cell.materials === 0));
    if (month < 12) game = step(game);
  }
  assert.ok(game.ended && game.history.length === 13 && game.history[12].summary.population > 0.9 * firstPopulation);
  assert.deepEqual(deserialize(serialize(game)), game);
});

test('the first council can legislate on markets and movement, and its actions survive a reload', () => {
  const first = createGame('council-actions', 12, 12, 4, 'foundations');
  const jobs = first.model.populationGroups.flat().length;
  const changed = enact(first, [
    { type: 'law', law: 'foodPriceControls', enabled: true },
    { type: 'law', law: 'freeMovement', enabled: false },
    { type: 'tax', tax: 'incomeTax', rate: 0.2 },
    { type: 'spending', service: 'police', amount: 0.6 },
  ]);
  assert.equal(changed.model.policy.laws.foodPriceControls, true);
  assert.equal(changed.model.policy.laws.freeMovement, false);
  assert.equal(changed.model.populationGroups.flat().length, jobs);
  const advanced = { type: 'subsidy', sector: 'sports', amount: 1, scope: { kind: 'national' } };
  assert.throws(() => enact(first, advanced), /This society/);
  assert.equal(enact(createGame('council-actions', 12, 12), advanced).model.policy.subsidies.sports, 1);
  assert.deepEqual(step(deserialize(serialize(changed))), step(changed));
});

test('the inspector follows settled tax receipts into household budgets and patrol pay into local incidents', () => {
  const first = createGame('council-ledger', 12, 12, 2, 'foundations');
  const preview = traceStep(first);
  assert.deepEqual(preview.result, step(first));
  const ids = rulesFor(first.model).map(rule => rule.id);
  assert.equal(ids.includes('employment.overseas-offers'), false);
  assert.equal(ids.includes('employment.next-month-earnings'), true);
  for (const [phase, rule, output, field, consumer] of [
    ['taxation', 'state.taxation', 'transfer.cash.incomeTax', 'incomeTaxCollected', 'households.saving'],
    ['fiscal', 'state.services', 'transfer.cash.patrol', 'patrolHours', 'crime.local-thefts'],
  ] as const) {
    const section = preview.phases.find(item => item.phase === phase)!;
    const cell = preview.result.model.cells.find(place => place[field] > 0)!;
    const graph = analyzeRuleInfluence(first, section, rule, output, preview, 0, cell.id);
    assert.ok(graph.writtenPaths.some(path => path.path === `cells.${cell.id}.${field}`));
    assert.ok(graph.consumers.some(node => node.ruleId === consumer), `Missing ${rule} → ${consumer}`);
    const rows = inspectTile(preview.result, cell.id).find(group => group.title === 'Taxes & patrols')!.readings;
    assert.ok(rows.some(row => row.value === cell[field] && (row.unit === 'hours/month' || row.unit === '₡/month')));
  }
});
