import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { enact } from '../src/sim/policy';
import { departingSavingsRule, foreignJobRule } from '../src/sim/population/border';
import { taxationRule } from '../src/sim/rules';
import { deserialize, serialize } from '../src/sim/save';
import type { Game } from '../src/sim/types';
import { crowns, crownsPerPerson, crownsPerPersonMonth } from '../src/sim/units';
import { createGame } from '../src/sim/world';

const border = [foreignJobRule, departingSavingsRule];
const peopleAtHome = (g: Game) => g.model.cells.reduce((sum, cell) => sum + cell.population, 0);
const domesticCash = (g: Game) => g.model.cells.reduce((sum, cell) => sum + cell.cash, 0);
const tax = (g: Game, rate: number) => enact(g, { type: 'tax', tax: 'incomeTax', rate });
const close = (a: number, b: number, tolerance = 0.00001) => assert.ok(Math.abs(a - b) < tolerance, `${a} vs ${b}`);

function jobMarket(seed: string): Game {
  const game = createGame(seed, 12, 12);
  game.model.foreignMarket = { ...game.model.foreignMarket, netPay: crownsPerPersonMonth(6), fare: crownsPerPerson(9), monthlyOfferChance: 0.5 };
  for (const cell of game.model.cells) {
    cell.cash = crowns(cell.population * 35);
    for (const group of game.model.populationGroups[cell.id]) {
      group.wealth = 30;
      group.income = 10;
    }
  }
  return game;
}

test('a change in take-home earnings moves actual residents and savings across the national border', () => {
  for (const seed of ['river-mouth', 'highlands', 'greenbelt']) {
    const base = jobMarket(seed);
    const low = step(tax(base, 0.20), border), high = step(tax(base, 0.65), border);
    assert.equal(low.model.departures.length, 0, 'eight crowns at home exceed the overseas six');
    assert.ok(high.model.diaspora > peopleAtHome(base) * 0.01, 'a realizable employment opportunity draws people');
    const crossed = high.model.departures.reduce((sum, move) => sum + move.count, 0);
    const savings = high.model.departures.reduce((sum, move) => sum + move.count * move.savingsPerPerson, 0);
    close(crossed, high.model.diaspora);
    close(peopleAtHome(high) + crossed, peopleAtHome(base));
    close(domesticCash(base) - domesticCash(high), savings);
    close(high.model.externalCash - base.model.externalCash, savings, 0.005);
    assert.ok(high.model.departures.every(move => base.model.populationGroups[move.cell].some(g => g.id === move.group && g.archetype === move.archetype)));
    assert.deepEqual(deserialize(serialize(high)), high);
    const settled = step(high, []);
    assert.deepEqual(settled.model.departures, []);
    assert.equal(settled.model.diaspora, high.model.diaspora);
    assert.deepEqual(settled, step(deserialize(serialize(high)), []));
  }
});

test('an overseas offer cannot move a person who cannot finance the crossing, reach the port, or receive the offer', () => {
  const rich = tax(jobMarket('crossing'), 0.65);
  const poor = structuredClone(rich), closed = structuredClone(rich), isolated = structuredClone(rich);
  for (const groups of poor.model.populationGroups) for (const group of groups) group.wealth = 0;
  closed.model.foreignMarket.monthlyOfferChance = 0;
  for (const edges of isolated.model.neighbors) edges.length = 0;
  assert.equal(step(poor, border).model.diaspora, 0);
  assert.equal(step(closed, border).model.diaspora, 0);
  const fromPortOnly = step(isolated, border);
  assert.ok(fromPortOnly.model.diaspora > 0);
  assert.ok(fromPortOnly.model.departures.every(move => move.cell === isolated.model.foreignMarket.port));
});

test('with fixed output and sufficient cash, a higher rate raises revenue by exactly its share of the base', () => {
  const initial = jobMarket('fixed-tax-base');
  const low = step(tax(initial, 0.25), [taxationRule]), high = step(tax(initial, 0.60), [taxationRule]);
  const output = initial.model.cells.reduce((sum, cell) => sum + cell.output, 0);
  close(high.model.budget.revenue - low.model.budget.revenue, output * 0.7 * (0.60 - 0.25));
  assert.equal(low.model.diaspora, 0);
});

test('production, the next tax base and later receipts respond to working residents actually leaving', () => {
  const open = tax(jobMarket('open-labor-market'), 0.65), closed = structuredClone(open);
  closed.model.foreignMarket.monthlyOfferChance = 0;
  let a = open, b = closed;
  a = step(a); b = step(b);
  close(a.model.budget.revenue, b.model.budget.revenue);
  assert.ok(a.model.diaspora > 0);
  const employed = (g: Game) => g.model.populationGroups.flat().reduce((sum, group) => sum + (group.employed ? group.count : 0), 0);
  assert.ok(employed(a) < employed(b));
  for (let month = 2; month <= 12; month++) { a = step(a); b = step(b); }
  assert.ok(a.history.at(-1)!.summary.output < b.history.at(-1)!.summary.output * 0.98);
  assert.ok(a.model.budget.revenue < b.model.budget.revenue * 0.98);
});
