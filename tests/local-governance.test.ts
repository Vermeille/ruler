import assert from 'node:assert/strict';
import test from 'node:test';
import { payableLocalTaxes, residentIncomeTaxRate } from '../src/sim/budget';
import { step } from '../src/sim/engine';
import { openLeanSeason } from '../src/sim/harvest-mandate';
import { recordMonth } from '../src/sim/history';
import { enact } from '../src/sim/policy';
import { livedApprovalRule, nextMonthEarningsRule } from '../src/sim/population/experience';
import { householdSavingRule } from '../src/sim/population/household-budget';
import { takeHomePay } from '../src/sim/population/living-conditions';
import { PATROL_COST_PER_HOUR } from '../src/sim/patrols';
import { rulesFor, taxationRule } from '../src/sim/rules';
import { deserialize, serialize } from '../src/sim/save';
import type { Game, Rule } from '../src/sim/types';
import { crowns, crownsPerMonth, people } from '../src/sim/units';
import { createGame } from '../src/sim/world';

const near = (a: number, b: number, tolerance = 1e-7) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`);

function payroll(available: number) {
  const game = createGame('review-paid-no-tax', 12, 12, 12, 'foundations');
  const site = game.model.cells.find(cell => game.model.populationGroups[cell.id].some(person => person.employed))!;
  for (const cell of game.model.cells) {
    game.model.externalCash = crowns(game.model.externalCash + cell.cash);
    cell.cash = crowns(0);
  }
  game.model.externalCash = crowns(game.model.externalCash - available);
  site.cash = crowns(available);
  site.output = crownsPerMonth(40);
  site.population = people(1);
  const worker = game.model.populationGroups[site.id].find(person => person.employed)!;
  game.model.populationGroups[site.id] = [{ ...worker, count: 1, income: 20, wealth: 10, usualReserves: 10 }];
  game.model.policy.incomeTax = 0.5;
  game.model.policy.businessTax = 0.25;
  return { game, site: site.id };
}

test('income withholding, business tax and public revenue follow the very same settled private payments', () => {
  for (const [available, wageTax, businessTax] of [[25, 10, 5], [6, 4, 2], [0, 0, 0]]) {
    const { game, site } = payroll(available);
    const before = game.model.treasury;
    const paid = step(game, [taxationRule, householdSavingRule]);
    const cell = paid.model.cells[site], worker = paid.model.populationGroups[site][0];
    near(cell.taxablePayroll, 20);
    near(cell.incomeTaxCollected, wageTax);
    near(cell.businessTaxCollected, businessTax);
    near(paid.model.treasury - before, wageTax + businessTax);
    near(paid.model.budget.revenue, wageTax + businessTax);
    near(cell.cash, available - wageTax - businessTax);
    const net = takeHomePay(worker.income, residentIncomeTaxRate(paid.model, cell));
    near(net, 20 - wageTax);
    const bills = 1.5 + 1.7 * cell.price;
    near(worker.wealth, 10 + 0.25 * (net - bills) + 0.01 * (cell.cash - 10));
    near(payableLocalTaxes(game.model, game.model.cells[site], crowns(55)).business, 0);
  }
});

test('when the private till is empty, changing the statutory tax on a 20-crown wage changes neither net pay nor saving', () => {
  const { game, site } = payroll(0);
  const pay = (rate: number) => step(enact(game, { type: 'tax', tax: 'incomeTax', rate }),
    [taxationRule, householdSavingRule]);
  const low = pay(0.20), high = pay(0.65);
  near(low.model.budget.revenue, 0);
  near(high.model.budget.revenue, 0);
  near(takeHomePay(20, residentIncomeTaxRate(low.model, low.model.cells[site])), 20);
  near(takeHomePay(20, residentIncomeTaxRate(high.model, high.model.cells[site])), 20);
  near(low.model.populationGroups[site][0].wealth, high.model.populationGroups[site][0].wealth);
});

test('simultaneous claims cannot turn an unpaid tax bill into government revenue or a household deduction', () => {
  const { game, site } = payroll(15);
  const supplier: Rule = {
    id: 'test.cash-invoice', direction: 'mapxel-to-mapxel', phase: 'taxation', description: 'Supplier invoice.',
    run: () => [{ kind: 'transfer', resource: 'cash', from: site, to: 'external', amount: crowns(15) }],
  };
  const paid = step(game, [supplier, taxationRule, householdSavingRule]);
  const cell = paid.model.cells[site];
  near(cell.incomeTaxCollected, 5);
  near(cell.businessTaxCollected, 2.5);
  near(cell.cash, 0);
  near(paid.model.budget.revenue, 7.5);
  near(paid.model.treasury - game.model.treasury, 7.5);
  near(takeHomePay(20, residentIncomeTaxRate(paid.model, cell)), 15);
});

test('a revised monthly wage is first taxed on the next payslip', () => {
  const { game, site } = payroll(100);
  const rules = [taxationRule, householdSavingRule, nextMonthEarningsRule];
  const first = step(game, rules);
  const revised = first.model.populationGroups[site][0].income;
  near(first.model.cells[site].taxablePayroll, 20);
  near(first.model.cells[site].incomeTaxCollected, 10);
  assert.ok(revised > 20);
  const second = step(first, rules);
  near(second.model.cells[site].taxablePayroll, revised);
  near(second.model.cells[site].incomeTaxCollected, revised * 0.5);
});

function harvestFailure(seed: string) {
  const game = createGame(seed, 18, 14, 12, 'foundations');
  game.scenario = openLeanSeason(game.model);
  game.history[0] = recordMonth(game);
  game.initial = game.history[0].summary;
  return game;
}

function cabinet(game: Game, incomeTax: number, police: number) {
  return enact(game, [
    { type: 'tax', tax: 'incomeTax', rate: incomeTax },
    { type: 'spending', service: 'police', amount: police },
  ]);
}

function districtMonth(game: Game) {
  const cells = game.scenario!.cells.map(id => game.model.cells[id]);
  const groups = cells.flatMap(cell => game.model.populationGroups[cell.id]);
  const count = groups.reduce((sum, group) => sum + group.count, 0);
  const mean = (key: 'wealth' | 'approval' | 'wellbeing') => groups.reduce((sum, g) => sum + g[key] * g.count, 0) / count;
  const billed = (key: 'patrolHours' | 'theftAttempts' | 'theftsPrevented' | 'taxablePayroll' | 'incomeTaxCollected' | 'businessTaxCollected') =>
    cells.reduce((sum, cell) => sum + cell[key], 0);
  return {
    residents: count, wealth: mean('wealth'), approval: mean('approval'), wellbeing: mean('wellbeing'),
    hours: billed('patrolHours'), attempts: billed('theftAttempts'), prevented: billed('theftsPrevented'),
    payroll: billed('taxablePayroll'), incomeTax: billed('incomeTaxCollected'), businessTax: billed('businessTaxCollected'),
    cash: game.model.treasury, debt: game.model.debt, publicRevenue: game.model.budget.revenue, funding: game.model.budget.funding,
    harvest: game.history.at(-1)!.harvest!,
  };
}

function year(game: Game, rules: readonly Rule[] = rulesFor(game.model)) {
  const frames = [];
  for (let month = 1; month <= 12; month++) {
    game = step(game, rules);
    frames.push(districtMonth(game));
  }
  return frames;
}

test('in the same grain district taxes bring in crowns, funded police buy patrols, and residents experience prices and safety over time', () => {
  for (const seed of ['red-fennel', 'alder-42']) {
    const opening = harvestFailure(seed);
    const lowTax = year(cabinet(opening, 0.15, 0.20));
    const taxed = year(cabinet(opening, 0.35, 0.20));
    const policed = year(cabinet(opening, 0.35, 0.50));
    const [a, b, c] = [lowTax[0], taxed[0], policed[0]];
    near(b.incomeTax - a.incomeTax, a.payroll * 0.20);
    near(a.businessTax, b.businessTax);
    near(c.incomeTax, b.incomeTax);
    const openingResidents = opening.scenario!.cells.reduce((sum, id) => sum + opening.model.cells[id].population, 0);
    near(b.hours * PATROL_COST_PER_HOUR, 0.20 * openingResidents);
    near(c.hours * PATROL_COST_PER_HOUR, 0.50 * openingResidents);
    near(a.harvest.eatenKg, b.harvest.eatenKg);
    near(b.harvest.eatenKg, c.harvest.eatenKg);
    near(a.harvest.storedKg, c.harvest.storedKg);
    assert.ok(b.cash - b.debt > a.cash - a.debt);
    assert.ok(c.cash - c.debt < b.cash - b.debt);
    assert.ok(b.wealth < a.wealth);

    const completed = (frames: typeof taxed) => frames.reduce((sum, month) => sum + month.attempts - month.prevented, 0);
    assert.ok(completed(policed) < completed(taxed), `${seed}: paid patrols reduce completed thefts over the year`);
    assert.ok(policed[11].wellbeing > taxed[11].wellbeing);
    assert.ok(policed[11].approval > taxed[11].approval);
    const withoutOpinion = rulesFor(opening.model).filter(rule => rule !== livedApprovalRule);
    const control = year(cabinet(opening, 0.35, 0.20), withoutOpinion);
    const morePolice = year(cabinet(opening, 0.35, 0.50), withoutOpinion);
    assert.ok(completed(morePolice) < completed(control));
    assert.ok(Math.abs(morePolice[11].approval - control[11].approval)
      < (policed[11].approval - taxed[11].approval) * 0.1);
  }
});

test('the opening reserve buys one month of police after both taxes are abolished and subsequent patrols require receipts', () => {
  const game = createGame('first-budget', 12, 12, 12, 'foundations');
  const residents = game.model.cells.reduce((sum, c) => sum + c.population, 0);
  near(game.model.treasury, residents * game.model.policy.spending.police);
  const noTax = enact(game, [
    { type: 'tax', tax: 'incomeTax', rate: 0 }, { type: 'tax', tax: 'businessTax', rate: 0 },
  ]);
  const first = step(noTax), second = step(deserialize(serialize(first)));
  near(first.model.budget.funding, 1);
  near(first.model.budget.spending, game.model.treasury);
  near(first.model.treasury, 0);
  near(second.model.budget.spending, 0);
  near(second.model.debt, 0);
  near(second.model.cells.reduce((sum, c) => sum + c.patrolHours, 0), 0);
  const operating = step(step(game));
  assert.ok(operating.model.budget.revenue > 0 && operating.model.budget.spending > 0);
});

test('with neither tax receipts nor public reserves or credit, promising more police buys no patrol and changes no ration', () => {
  const opening = harvestFailure('red-fennel');
  opening.model.externalCash = crowns(opening.model.externalCash + opening.model.treasury);
  opening.model.treasury = crowns(0);
  opening.model.policy.businessTax = 0;
  const low = districtMonth(step(cabinet(opening, 0, 0.20)));
  const high = districtMonth(step(cabinet(opening, 0, 0.50)));
  near(low.publicRevenue, 0); near(high.publicRevenue, 0);
  near(low.hours, 0); near(high.hours, 0);
  near(low.debt, 0); near(high.debt, 0);
  near(low.funding, 0); near(high.funding, 0);
  near(low.prevented, 0); near(high.prevented, 0);
  near(low.attempts, high.attempts);
  near(low.harvest.eatenKg, high.harvest.eatenKg);
  near(low.harvest.storedKg, high.harvest.storedKg);
  near(low.approval, high.approval);
});
