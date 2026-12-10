import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/world';
import { step } from '../src/sim/engine';
import { enact, forecastBudget, previewActions } from '../src/sim/policy';
import { fiscalRule } from '../src/sim/rules/state';
import { SECTORS, SERVICES } from '../src/sim/types';
import { crowns, crownsPerPersonMonth } from '../src/sim/units';

function payrollFixture() {
  const game = createGame('farm-grant-payroll', 12, 12);
  const cell = game.model.cells.find(place => place.population > 0)!;
  const groups = game.model.populationGroups[cell.id];
  for (const service of SERVICES) game.model.policy.spending[service] = 0;
  for (const sector of SECTORS) game.model.policy.subsidies[sector] = 0;
  game.model.debt = crowns(0);
  const adults = groups.filter(group => group.lifeStage === 'adult');
  for (const [index, group] of adults.entries()) {
    group.occupation = 'agriculture';
    group.employed = index % 2 === 0;
    group.health = 0.3;
  }
  // The cabinet must quote the authoritative payroll even when the map's last projection differs.
  cell.agriculture = 0; cell.sports = 0; cell.manufacturing = 0; cell.services = 1;
  const workers = adults.reduce((count, group) => count + (group.employed ? group.count : 0), 0);
  assert.ok(workers > 0 && workers < cell.population);
  const rate = crownsPerPersonMonth(2);
  const action = { type: 'subsidy', sector: 'agriculture', amount: rate, scope: { kind: 'cells', ids: [cell.id] } } as const;
  return { game, cell, workers, rate, action };
}

for (const funding of [1, 0.25]) {
  test(`a farm grant at ${funding * 100}% funding follows the employed headcount from cabinet quote to payment`, () => {
    const { game, cell, workers, rate, action } = payrollFixture();
    const bill = workers * rate;
    game.model.treasury = crowns(bill * funding);
    assert.ok(Math.abs(previewActions(game, action).monthlyChange + bill) < 1e-8);
    const enacted = enact(game, action);
    assert.ok(Math.abs(forecastBudget(enacted.model).spending - bill) < 1e-8);
    const paid = step(enacted, [fiscalRule]);
    assert.ok(Math.abs(paid.model.budget.funding - funding) < 1e-9);
    assert.ok(Math.abs(paid.model.budget.spending - bill * funding) < 1e-8);
    assert.ok(Math.abs(paid.model.cells[cell.id].cash - cell.cash - bill * funding) < 1e-8);
    assert.ok(Math.abs(paid.model.treasury) < 1e-8);
    assert.equal(paid.model.externalCash, enacted.model.externalCash);
    for (const other of paid.model.cells) if (other.id !== cell.id) assert.equal(other.cash, game.model.cells[other.id].cash);
  });
}

test('a district without employed farmers has no agriculture subsidy bill', () => {
  const { game, cell, action } = payrollFixture();
  for (const group of game.model.populationGroups[cell.id]) group.employed = false;
  cell.agriculture = 1; cell.services = 0;
  assert.equal(previewActions(game, action).monthlyChange, 0);
  const paid = step(enact(game, action), [fiscalRule]);
  assert.equal(paid.model.budget.spending, 0);
  assert.equal(paid.model.cells[cell.id].cash, cell.cash);
});
