import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { projectGrainAccounts } from '../src/sim/grain-accounts';
import { ownGrainMealsRule } from '../src/sim/grain-market';
import { FOOTPATH_KG_PER_MONTH, grainRouteCapacityKg, grainRouteKey } from '../src/sim/grain-routes';
import { grainNoticesRule, grainPathsRule, LINK_FREIGHT_PER_KG } from '../src/sim/rules/grain-paths';
import { deserialize, serialize } from '../src/sim/save';
import { traceStep } from '../src/sim/trace';
import type { Game, PopulationGroup } from '../src/sim/types';
import { crowns, foodMassKg, foodPrice, kilograms, people } from '../src/sim/units';
import { createAgrarianGame } from '../src/sim/world';
import { analyzeRule } from '../src/dev/rule-analysis';
import { analyzeRuleInfluence } from '../src/dev/rule-influence';
import { formatRuleOutput } from '../src/ui/sim-units';

const marketRules = [ownGrainMealsRule, grainPathsRule, grainNoticesRule];
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);

/** Use three real adjoining places and their actual population accounts. Everyone else is absent. */
function corridor({ carrier = true, funded = true } = {}) {
  const game = createAgrarianGame('grain-road', 12, 12);
  const model = game.model;
  const middle = model.cells.find(cell => model.neighbors[cell.id].length >= 3)!;
  const [farm, village, unused] = model.neighbors[middle.id];
  const relay = middle.id;
  assert.ok(!model.neighbors[farm].includes(village));
  const farmer = model.populationGroups[farm].find(group => group.lifeStage === 'adult')!;
  const porter = model.populationGroups[relay].find(group => group.lifeStage === 'adult')!;
  const customer = model.populationGroups[village].find(group => group.lifeStage === 'child')!;
  for (const cell of model.cells) {
    model.populationGroups[cell.id] = [];
    cell.population = people(0);
    cell.price = foodPrice(1.8);
  }
  const inhabit = (id: number, original: PopulationGroup, changes: Partial<PopulationGroup>) => {
    const group = { ...original, grainStockKgPerPerson: 0, grainAskPerKg: 0.1, ...changes };
    model.populationGroups[id] = [group];
    model.cells[id].population = people(group.count);
  };
  inhabit(farm, farmer, { count: 100, occupation: 'agriculture', employed: true, wealth: 5, grainStockKgPerPerson: 300 });
  inhabit(relay, porter, { count: 8, occupation: carrier ? 'services' : null, employed: carrier, wealth: funded ? 500 : 0 });
  inhabit(village, customer, { count: 100, wealth: funded ? 60 : 0 });
  projectGrainAccounts(model, model.cells.map(cell => cell.id));
  return { game, farm, relay, village, unused };
}

const totalStock = (game: Game) => game.model.cells.reduce((sum, cell) => sum + foodMassKg(cell.food), 0);
const totalMoney = (game: Game) => game.model.cells.reduce((sum, cell) => sum + cell.cash, 0);
const meals = (game: Game, cell?: number) => (cell === undefined ? game.model.populationGroups : [game.model.populationGroups[cell]])
  .flat().reduce((sum, group) => sum + (group.grainEatenKgPerPerson ?? 0) * group.count, 0);

test('the rule inspector shows the paid mass on the same link as the settlement receipt', () => {
  const { game, farm, relay } = corridor();
  const preview = traceStep(game, marketRules), phase = preview.phases.find(p => p.phase === 'trade')!;
  const design = analyzeRule(game, phase, grainPathsRule.id, false, relay)!;
  assert.ok(design.outputs.some(output => output.key === 'grain.delivered'));
  const deliveries = design.footprintFlows.filter(flow => flow.outputKey === 'grain.delivered');
  assert.ok(deliveries.every(flow => flow.from === farm && flow.to === relay));
  const kg = deliveries.reduce((sum, flow) => sum + flow.amount * 18, 0);
  const key = grainRouteKey(farm, relay);
  near(kg, preview.result.model.grainRoutes![key].carriedKg);
  assert.equal(formatRuleOutput('grain.delivered', kg), '540 kg');
  const influence = analyzeRuleInfluence(game, phase, grainPathsRule.id, 'grain.delivered', preview, 0, farm);
  assert.ok(influence.writtenPaths.some(path => path.path === `grainRoutes.${key}.carriedKg`));
});

test('a relay buys its cargo, carries it one link per month, and receives the fee paid by the distant village', () => {
  const { game, farm, relay, village, unused } = corridor();
  const firstKey = grainRouteKey(farm, relay), secondKey = grainRouteKey(relay, village);
  assert.deepEqual(game.model.grainRoutes, {});
  const first = step(game, marketRules);
  const bought = foodMassKg(first.model.cells[relay].food);
  near(meals(first, relay), 144);
  near(bought, 396);
  assert.ok(first.model.cells[relay].cash < game.model.cells[relay].cash);
  near(first.model.cells[farm].cash - game.model.cells[farm].cash, game.model.cells[relay].cash - first.model.cells[relay].cash);
  near(first.model.grainRoutes![firstKey].carriedKg, FOOTPATH_KG_PER_MONTH);
  near(grainRouteCapacityKg(first.model.grainRoutes![firstKey]), FOOTPATH_KG_PER_MONTH);
  near(meals(first, village), 0);
  assert.equal(first.model.grainRoutes![secondKey], undefined);
  assert.ok(first.foodShipments.every(s => s.from === farm && s.to === relay && s.paid! > 0));

  const next = step(first, marketRules);
  const arrivals = next.foodShipments.filter(s => s.from === relay && s.to === village);
  const kgAtVillage = arrivals.reduce((sum, s) => sum + foodMassKg(s.amount), 0);
  const paid = arrivals.reduce((sum, s) => sum + s.paid!, 0);
  const fee = arrivals.reduce((sum, s) => sum + s.freightPaid!, 0);
  assert.ok(kgAtVillage > 0 && kgAtVillage <= bought);
  near(kgAtVillage, 252);
  near(meals(next, village), kgAtVillage);
  near(first.model.cells[village].cash - next.model.cells[village].cash, paid);
  near(fee, kgAtVillage * LINK_FREIGHT_PER_KG);
  near(paid, 27.72);
  const carrier = next.model.populationGroups[relay][0];
  near(carrier.freightEarningsPerPerson! * carrier.count, fee);
  near(next.model.grainRoutes![secondKey].carriedKg, kgAtVillage);
  near(next.model.grainRoutes![firstKey].carriedKg, 594);
  assert.equal(next.model.grainRoutes![grainRouteKey(relay, unused)], undefined);
  assert.equal(next.model.grainRoutes![grainRouteKey(farm, village)], undefined);
  near(totalStock(game), totalStock(next) + meals(first) + meals(next));
  near(totalMoney(game), totalMoney(next));
  assert.deepEqual(traceStep(first, marketRules).result, next);
});

test('one carrier shares the same 540 kg of monthly carrying time between the two paths', () => {
  const { game, farm, relay, village } = corridor();
  game.model.populationGroups[relay][0].count = 1;
  game.model.cells[relay].population = people(1);
  projectGrainAccounts(game.model, [relay]);
  const second = step(step(game, marketRules), marketRules);
  const incoming = second.model.grainRoutes![grainRouteKey(farm, relay)].carriedKg;
  const outgoing = second.model.grainRoutes![grainRouteKey(relay, village)].carriedKg;
  near(outgoing, 504);
  near(incoming, 36);
  near(incoming + outgoing, 540);
});

test('a remote buyer’s notice reaches the farm through its neighbors before grain can travel back along three links', () => {
  const { game, farm, relay, village } = corridor();
  const model = game.model;
  const buyer = model.neighbors[village].find(id => id !== relay && !model.neighbors[farm].includes(id))!;
  assert.ok(buyer !== undefined && !model.neighbors[relay].includes(buyer));
  model.populationGroups[buyer] = model.populationGroups[village];
  model.cells[buyer].population = model.cells[village].population;
  const firstCarrier = model.populationGroups[relay][0];
  firstCarrier.grainStockKgPerPerson = 18;
  model.populationGroups[village] = [{ ...firstCarrier, id: model.nextPopulationGroupId++ }];
  model.cells[village].population = people(firstCarrier.count);
  projectGrainAccounts(model, [relay, village, buyer]);

  // Isolate freight and communication. The two relays already hold their own rations.
  let announcing = game, silent = game;
  const passages: number[][] = [];
  for (let month = 1; month <= 5; month++) {
    announcing = step(announcing, [grainPathsRule, grainNoticesRule]);
    silent = step(silent, [grainPathsRule]);
    for (const shipment of announcing.foodShipments) passages.push([month, shipment.from, shipment.to]);
    if (month === 1) {
      assert.ok(announcing.model.cells[buyer].grainRequestKg > 0);
      assert.equal(announcing.model.cells[village].grainRequestKg, 0);
    }
    if (month === 2) assert.ok(announcing.model.cells[village].grainRequestKg > 0);
    assert.deepEqual(silent.foodShipments, []);
    if (month < 5) near(meals(announcing, buyer), 0);
  }
  assert.deepEqual(passages.find(([, from]) => from === farm), [3, farm, relay]);
  assert.deepEqual(passages.find(([, from, to]) => from === relay && to === village), [4, relay, village]);
  assert.deepEqual(passages.find(([, , to]) => to === buyer), [5, village, buyer]);
  assert.ok(meals(announcing, buyer) > 0);
  near(meals(silent, buyer), 0);
  near(totalMoney(announcing), totalMoney(game));
});

/** One seller completes a 400 kg delivery first. Next month both sellers tender for an 18 kg meal. */
function competingFarms(olderIndex: number, newerPrice: number, otherCustomers = 0) {
  const { game, farm, relay, village } = corridor();
  const sources = [farm, village].sort((a, b) => a - b);
  const older = sources[olderIndex], newer = sources[1 - olderIndex];
  const model = game.model;
  const secondId = model.populationGroups[village][0].id;
  model.populationGroups[village] = [{ ...model.populationGroups[farm][0], id: secondId }];
  model.populationGroups[older][0].grainStockKgPerPerson = 22;
  model.populationGroups[newer][0].grainStockKgPerPerson = 18;
  model.populationGroups[relay][0].count = 30;
  model.cells[relay].population = people(30);
  projectGrainAccounts(model, [...sources, relay]);
  const last = step(game, marketRules);
  near(last.model.grainRoutes![grainRouteKey(older, relay)].carriedKg, 400);
  assert.equal(last.model.grainRoutes![grainRouteKey(newer, relay)], undefined);

  for (const id of sources) last.model.populationGroups[id][0].grainStockKgPerPerson = 100;
  last.model.populationGroups[newer][0].grainAskPerKg = newerPrice;
  last.model.populationGroups[relay][0].count = 1;
  if (otherCustomers) {
    last.model.populationGroups[relay].push({ ...last.model.populationGroups[relay][0], id: last.model.nextPopulationGroupId++,
      count: otherCustomers, occupation: null, employed: false });
  }
  last.model.cells[relay].population = people(1 + otherCustomers);
  projectGrainAccounts(last.model, [...sources, relay]);
  const receipts = step(last, marketRules).foodShipments;
  assert.ok(receipts.length && receipts.every(r => r.to === relay && r.from === receipts[0].from));
  near(receipts.reduce((kg, r) => kg + foodMassKg(r.amount), 0), 18 * (1 + otherCustomers));
  return { from: receipts[0].from, paid: receipts.reduce((sum, r) => sum + r.paid!, 0), older, newer };
}

test('equal prices favor the path with paid traffic whichever farm has the lower ID, but cheaper grain wins on a fresh path', () => {
  for (const older of [0, 1]) {
    const equal = competingFarms(older, 0.1);
    assert.equal(equal.from, equal.older);
    near(equal.paid, 1.8);
    const cheaper = competingFarms(older, 0.09);
    assert.equal(cheaper.from, cheaper.newer);
    near(cheaper.paid, 1.62);
  }
});

test('one carrier can devote all 540 kg to the winning offer when the competing farmers could both fill the load', () => {
  const equal = competingFarms(1, 0.1, 29);
  assert.equal(equal.from, equal.older);
  near(equal.paid, 59.22);
  const cheaper = competingFarms(1, 0.09, 29);
  assert.equal(cheaper.from, cheaper.newer);
  near(cheaper.paid, 53.82);
});

test('floating-point meal residues create no orders, invoices or travelled paths', () => {
  const { game, relay, village } = corridor();
  for (const id of [relay, village]) game.model.populationGroups[id][0].grainStockKgPerPerson = 18 - 2 * Number.EPSILON * 18;
  projectGrainAccounts(game.model, [relay, village]);
  const next = step(game, marketRules);
  assert.deepEqual(next.foodShipments, []);
  assert.deepEqual(next.model.grainRoutes, {});
  assert.equal(next.model.cells[relay].grainRequestKg, 0);
  assert.equal(next.model.cells[village].grainRequestKg, 0);
  near(totalMoney(next), totalMoney(game));
});

test('an unpaid offer and a village without a carrier each leave the footpaths unused', () => {
  for (const options of [{ funded: false }, { carrier: false }]) {
    const { game, village } = corridor(options);
    const month = step(step(game, marketRules), marketRules);
    assert.deepEqual(month.foodShipments, []);
    assert.deepEqual(month.model.grainRoutes, {});
    near(meals(month, village), 0);
    near(totalMoney(game), totalMoney(month));
  }
});

test('only delivered weight makes next month’s path wider, which then wears away in idle months', () => {
  const { game, farm, relay, unused } = corridor();
  const used = grainRouteKey(farm, relay), untouched = grainRouteKey(relay, unused);
  const busy = step(game, marketRules), firstIdle = step(busy, []), idle = step(firstIdle, []);
  const kg = busy.model.grainRoutes![used].carriedKg;
  near(firstIdle.model.grainRoutes![used].recentFreightKg, kg);
  near(grainRouteCapacityKg(firstIdle.model.grainRoutes![used]), FOOTPATH_KG_PER_MONTH + kg / 10);
  near(firstIdle.model.grainRoutes![used].carriedKg, 0);
  near(idle.model.grainRoutes![used].recentFreightKg, kg * 5 / 6);
  assert.ok(grainRouteCapacityKg(idle.model.grainRoutes![used]) < grainRouteCapacityKg(firstIdle.model.grainRoutes![used]));
  assert.equal(idle.model.grainRoutes![untouched], undefined);
  near(grainRouteCapacityKg(idle.model.grainRoutes![untouched]), FOOTPATH_KG_PER_MONTH);
});

test('the first-visit rule pack hauls real grain and restores its route capacity and next month exactly', () => {
  const opening = createAgrarianGame('alder-42', 12, 12);
  let traded = opening;
  for (let month = 0; month < 12 && !traded.foodShipments.length; month++) traded = step(traded);
  assert.ok(traded.foodShipments.reduce((kg, s) => kg + foodMassKg(s.amount), 0) > 1);
  assert.ok(traded.foodShipments.every(s => s.paid! > 0 && s.freightPaid! >= 0));
  const restored = deserialize(serialize(traded));
  assert.deepEqual(restored.model.grainRoutes, traded.model.grainRoutes);
  assert.deepEqual(step(restored), step(traded));
  const missingInvoice = structuredClone(traded);
  missingInvoice.foodShipments = [];
  assert.throws(() => deserialize(serialize(missingInvoice)));
  const first = Object.values(traded.model.grainRoutes!)[0];
  first.carriedKg = kilograms(grainRouteCapacityKg(first) + 1);
  assert.throws(() => deserialize(serialize(traded)));
  assert.equal(opening.model.treasury, crowns(0));
});
