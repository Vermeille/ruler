import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { isCultivator, isGrainCarrier, projectGrainAccounts } from '../src/sim/grain-accounts';
import { familyProvisionsRule, ownGrainMealsRule, localGrainMarketRule, grainMealReportRule } from '../src/sim/grain-market';
import { missedMealsRule, hungryGroupDeathsRule, farmFamilyBirthsRule } from '../src/sim/agrarian-demography';
import { sellerPriceRule, marketBoardRule, workReturnsRule, observableWorkRule } from '../src/sim/agrarian-livelihoods';
import { grainPathsRule } from '../src/sim/rules/grain-paths';
import { productionRule, storeFarmHarvestRule } from '../src/sim/rules/farms';
import { populationAgingRule, populationLifeStageRule } from '../src/sim/population/aging';
import { rulesFor } from '../src/sim/rules';
import { traceMonth, traceStep } from '../src/sim/trace';
import { deserialize, serialize } from '../src/sim/save';
import { crowns, foodMassKg, foodPrice, millimetres, people, personMonths } from '../src/sim/units';
import { createAgrarianGame, createMandate } from '../src/sim/world';
import type { Game, PopulationGroup } from '../src/sim/types';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, `${a} vs ${b}`);
const meals = [ownGrainMealsRule, localGrainMarketRule, grainMealReportRule];
const hunger = [missedMealsRule, hungryGroupDeathsRule];
function fields() {
  const game = createAgrarianGame('two-fields', 12, 12, 240);
  const model = game.model;
  const farm = model.cells.find(c => model.neighbors[c.id].length >= 2)!;
  const [village, other] = model.neighbors[farm.id];
  const proto = model.populationGroups[farm.id].find(isCultivator)!;
  for (const cell of model.cells) {
    model.populationGroups[cell.id] = [];
    cell.food = cell.foodMade = cell.foodUsed = personMonths(0);
    cell.cash = crowns(0);
    cell.population = people(0);
    if (cell.biome !== 'water') cell.price = cell.previousGrainQuote = foodPrice(1.8);
  }
  function resident(id: number, count: number, state: Partial<PopulationGroup> = {}) {
    const group = { ...proto, id: model.nextPopulationGroupId++, count, age: 30, wealth: 0,
      grainStockKgPerPerson: 0, grainInventoryCostPerPerson: 0, grainAskPerKg: 0.1, ...state };
    model.populationGroups[id].push(group);
    model.cells[id].population = people(model.cells[id].population + count);
    projectGrainAccounts(model, [id]);
    return group;
  }
  return { game, farm: farm.id, village, other, resident };
}
const group = (g: Game, cell: number, id: number) => g.model.populationGroups[cell].find(p => p.id === id);
const adultCarrier = { occupation: 'services' as const, employed: true };

test('weather advances without people; soil water and real farm workers are both necessary for a harvest', () => {
  const { game, farm, village, resident } = fields();
  let empty = game;
  for (let month = 0; month < 3; month++) empty = step(empty);
  assert.notEqual(game.model.cells[farm].airTemperatureC, empty.model.cells[farm].airTemperatureC);
  assert.equal(empty.history.at(-1)!.grain!.harvestedKg, 0);
  assert.ok(empty.model.cells.every(c => c.population === 0 && c.food === 0));
  const owner = resident(farm, 8), carrier = resident(village, 8, adultCarrier);
  projectGrainAccounts(game.model, [farm, village]);
  const dry = structuredClone(game);
  game.model.cells[farm].soilWaterMm = millimetres(45);
  dry.model.cells[farm].soilWaterMm = millimetres(0);
  const rules = [productionRule, storeFarmHarvestRule, ...meals];
  const wet = step(game, rules), arid = step(dry, rules);
  assert.ok(foodMassKg(wet.model.cells[farm].foodMade) > 8 * 18);
  assert.equal(arid.model.cells[farm].foodMade, 0);
  assert.equal(wet.model.cells[village].foodMade, 0);
  near(group(wet, farm, owner.id)!.grainEatenKgPerPerson!, 18);
  near(group(wet, village, carrier.id)!.grainEatenKgPerPerson!, 0);
  assert.deepEqual(traceStep(game, rules).result, wet);
});

test('opening one neighboring market prevents starvation in a village with the same weather, residents and cash', () => {
  const { game, farm, village, resident } = fields();
  resident(farm, 10, { grainStockKgPerPerson: 300 });
  resident(farm, 1, { ...adultCarrier, grainStockKgPerPerson: 100 });
  resident(village, 10, { age: 8, lifeStage: 'child', employed: false, occupation: null, wealth: 9 });
  const countryMoney = (g: Game) => g.model.cells.reduce((sum, c) => sum + c.cash, 0);
  let connected = game, isolated = game, famineDeaths = 0;
  for (let month = 0; month < 3; month++) {
    connected = step(connected, [...meals, grainPathsRule, ...hunger]);
    isolated = step(isolated, [...meals, ...hunger]);
    famineDeaths += isolated.model.cells[village].starvationDeaths;
    near(foodMassKg(connected.model.cells[village].foodUsed), 180);
    near(connected.model.cells[village].starvationDeaths, 0);
    near(countryMoney(connected), countryMoney(game));
    near(countryMoney(isolated), countryMoney(game));
  }
  assert.equal(famineDeaths, 10);
  assert.equal(connected.model.cells[village].population, 10);
  assert.equal(isolated.model.cells[village].population, 0);
  assert.equal(isolated.model.unclaimedEstates![village].cash, 90);
  assert.ok(foodMassKg(isolated.model.cells[farm].food) > 180);
  assert.equal(isolated.foodShipments.length, 0);
  assert.ok(connected.model.cells[farm].cash > isolated.model.cells[farm].cash);
  const recovered = step(deserialize(serialize(isolated)), [...meals, ...hunger]);
  near(recovered.model.cells[village].cash, 90);
});

test('replacing a missing ration clears a household’s deficit before mortality settles', () => {
  const { game, farm, resident } = fields();
  const g = resident(farm, 10, { grainStockKgPerPerson: 18, missedRationDays: 29 });
  const fed = step(game, [...meals, ...hunger]);
  assert.equal(group(fed, farm, g.id)!.missedRationDays, 0);
  assert.equal(fed.model.cells[farm].starvationDeaths, 0);
  g.grainStockKgPerPerson = 0;
  projectGrainAccounts(game.model, [farm]);
  const hungry = step(game, [...meals, ...hunger]);
  assert.ok(hungry.model.cells[farm].starvationDeaths > 0);
});

test('a child born to fed growers reaches eighteen and takes local work during the twenty-year run', () => {
  const { game, farm, resident } = fields();
  resident(farm, 100, { age: 21, grainStockKgPerPerson: 10000 });
  const rules = [familyProvisionsRule, ...meals, ...hunger, farmFamilyBirthsRule, populationAgingRule, populationLifeStageRule, workReturnsRule, observableWorkRule];
  let year = game;
  for (let i = 0; i < 12; i++) year = step(year, rules);
  const baby = year.model.populationGroups[farm].find(g => g.age === 0)!;
  assert.equal(baby.count, 3);
  assert.equal(baby.wealth, 0);
  assert.equal(baby.grainStockKgPerPerson ?? 0, 0);
  assert.equal(year.history.at(-1)!.grain!.births, 3);
  for (let i = 0; i < 215; i++) year = step(year, rules);
  assert.equal(group(year, farm, baby.id)!.lifeStage, 'child');
  year = step(year, rules);
  const grown = group(year, farm, baby.id)!;
  near(grown.age, 18);
  assert.ok(isCultivator(grown));
  assert.equal(year.model.domesticMoves.length, 0);
});

test('price trials follow each seller’s own realized margin and reverse a move that lost sales', () => {
  const { game, farm, resident } = fields();
  const cheap = resident(farm, 1, { grainStockKgPerPerson: 150, grainAskPerKg: 1.8 / 18, priorGrainAskPerKg: 1.75 / 18, priorGrainMarginPerPerson: 1 });
  const dear = resident(farm, 1, { grainStockKgPerPerson: 150, grainAskPerKg: 3.6 / 18 });
  resident(farm, 1, { ...adultCarrier, wealth: 18 });
  const rules = [...meals, sellerPriceRule, marketBoardRule];
  const sold = step(game, rules);
  near(group(sold, farm, cheap.id)!.grainReceiptsPerPerson!, 1.8);
  near(group(sold, farm, cheap.id)!.grainAskPerKg!, 1.85 / 18);
  near(group(sold, farm, dear.id)!.grainAskPerKg!, 3.55 / 18);
  near(sold.model.cells[farm].price, 1.85);
  // Same customer and same quote, but a worse realized month than this grower previously earned.
  cheap.priorGrainMarginPerPerson = 3;
  const smallerMargin = step(game, rules);
  near(group(smallerMargin, farm, cheap.id)!.grainAskPerKg!, 1.75 / 18);
});

test('a farmer’s own meal delivers only its value above its inventory cost', () => {
  for (const cost of [0, 1.8, 3.6]) {
    const { game, farm, resident } = fields();
    resident(farm, 1, { grainStockKgPerPerson: 18, grainInventoryCostPerPerson: cost });
    const paid = step(game, [...meals, workReturnsRule]);
    near(paid.model.cells[farm].farmReturnPerWorker, 1.8 - cost);
  }
});

test('real freight recruits farm workers; when customers have no money the same workers stay on the land', () => {
  function market(wallet: number) {
    const { game, farm, village, resident } = fields();
    resident(farm, 100, { grainStockKgPerPerson: 180 });
    resident(farm, 1, { ...adultCarrier, grainStockKgPerPerson: 18 });
    resident(village, 100, { age: 8, lifeStage: 'child', employed: false, occupation: null, wealth: wallet });
    const next = step(game, [...meals, grainPathsRule, workReturnsRule, observableWorkRule]);
    return { cell: next.model.cells[farm], carriers: next.model.populationGroups[farm].filter(isGrainCarrier).reduce((s, g) => s + g.count, 0) };
  }
  const funded = market(9), unfunded = market(0);
  near(funded.cell.carrierReturnPerWorker, 5.4);
  near(unfunded.cell.carrierReturnPerWorker, 0);
  assert.ok(funded.cell.carrierReturnPerWorker > funded.cell.farmReturnPerWorker);
  assert.ok(unfunded.cell.farmReturnPerWorker > unfunded.cell.carrierReturnPerWorker);
  assert.ok(funded.carriers > 1 && unfunded.carriers <= 1);
  const { game, farm, resident } = fields();
  resident(farm, 10, { grainStockKgPerPerson: 54 });
  resident(farm, 100, { ...adultCarrier, grainStockKgPerPerson: 18 });
  const quiet = step(game, [...meals, workReturnsRule, observableWorkRule]);
  near(quiet.model.populationGroups[farm].filter(isCultivator).reduce((s,g) => s + g.count, 0), 14);
});

test('the opening, replay, and inspector use the same agricultural rules and whole residents', () => {
  const opening = createMandate();
  assert.equal(opening.model.society, 'agrarian');
  assert.equal(opening.model.mandate, 240);
  const ids = rulesFor(opening.model).map(rule => rule.id);
  assert.ok(ids.includes('trade.grain-paths') && ids.includes('work.choose-livelihood') && ids.includes('families.have-children'));
  assert.ok(ids.every(id => !/^(migration|tax|crime|police|border|government)\./.test(id)));
  const g = createAgrarianGame('replay', 12, 12, 12);
  const first = step(g);
  assert.deepEqual(traceStep(g).result, first);
  assert.deepEqual(step(deserialize(serialize(first))), step(first));
  assert.ok(first.model.populationGroups.flat().every(cohort => Number.isInteger(cohort.count)));
  assert.equal(first.history.at(-1)!.summary.treasury, 0);
});

test('a carrier on a generated island resells previously purchased grain to households beyond the original farm', () => {
  let game = createMandate('red-fennel');
  const earlierCargo = new Map<number, Set<number>>();
  for (let month = 1; month <= 8; month++) {
    const trace = traceMonth(game);
    const purchases: { porter: number; origin: number }[] = [];
    let relay = false;
    for (const phase of trace) {
      if (phase.phase !== 'trade') continue;
      const orders = phase.rules.find(rule => rule.id === grainPathsRule.id)!;
      // Each settled lot credits its sellers, then debits buyers, then distributes freight.
      let sellers: number[] = [], shipped = false;
      for (const [index, e] of orders.effects.entries()) {
        if (e.kind !== 'population-state' || orders.allocated[index] <= 0) continue;
        if ((e.change.grainSoldKgPerPerson ?? 0) > 0) {
          if (shipped) sellers = [];
          shipped = false;
          if ((e.change.grainCostOfSalesPerPerson ?? 0) > 0) sellers.push(e.group);
        }
        const bill = e.grainDelivery;
        if (!bill) continue;
        shipped = true;
        if ((e.change.grainStockKgPerPerson ?? 0) > 0 && (e.change.grainInventoryCostPerPerson ?? 0) > 0) {
          purchases.push({ porter: e.group, origin: bill.from });
        }
        if (foodMassKg(bill.amount) > 1 && (e.change.grainEatenKgPerPerson ?? 0) > 0) {
          relay ||= sellers.some(id => [...(earlierCargo.get(id) ?? [])].some(origin =>
            origin !== bill.to && !game.model.neighbors[origin].includes(bill.to)));
        }
      }
      break;
    }
    if (relay) return;
    for (const { porter, origin } of purchases) {
      const suppliers = earlierCargo.get(porter) ?? new Set<number>();
      suppliers.add(origin);
      earlierCargo.set(porter, suppliers);
    }
    game = step(game);
  }
  assert.fail('No paid intermediary sold a meal beyond the farm’s immediate neighbors in the opening eight months.');
});
