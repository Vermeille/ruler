import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { projectGrainAccounts } from '../src/sim/grain-accounts';
import { familyProvisionsRule, familyFoodMoneyRule, grainMarketEffects, grainMealReportRule, grainMealWellbeingRule,
  localGrainMarketRule, ownGrainMealsRule, type GrainOrder } from '../src/sim/grain-market';
import { productionRule, storeFarmHarvestRule } from '../src/sim/rules/farms';
import { deserialize, serialize } from '../src/sim/save';
import type { Game, PopulationGroup, Rule } from '../src/sim/types';
import { crowns, crownsPerKg, crownsPerPerson, foodMassKg, foodPrice, kilograms, kilogramsPerPerson, people, personMonths } from '../src/sim/units';
import { createAgrarianGame } from '../src/sim/world';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, `${a} vs ${b}`);
const mealRules = [familyProvisionsRule, familyFoodMoneyRule, ownGrainMealsRule, localGrainMarketRule, grainMealReportRule, grainMealWellbeingRule];

function villages() {
  const game = createAgrarianGame('grain-buyers', 12, 12, 24);
  const base = game.model.populationGroups.flat().find(g => g.lifeStage === 'adult')!;
  const middle = game.model.cells.find(cell => game.model.neighbors[cell.id].length >= 2)!;
  const [left, right] = game.model.neighbors[middle.id];
  for (const cell of game.model.cells) {
    game.model.populationGroups[cell.id] = [];
    cell.population = people(0);
    cell.cash = crowns(0);
    cell.food = cell.foodUsed = personMonths(0);
    if (cell.biome !== 'water') cell.price = foodPrice(1.8);
  }
  function resident(cell: number, role: 'farmer' | 'carrier' | 'unemployed' | 'child',
    wallet: number, grainKg: number, family = 1, count = 1) {
    const group: PopulationGroup = { ...base, id: game.model.nextPopulationGroupId++, archetype: family, count,
      lifeStage: role === 'child' ? 'child' : 'adult', age: role === 'child' ? 8 : 32,
      employed: role === 'farmer' || role === 'carrier',
      occupation: role === 'farmer' ? 'agriculture' : role === 'carrier' ? 'services' : null,
      wealth: crownsPerPerson(wallet), grainStockKgPerPerson: kilogramsPerPerson(grainKg), grainAskPerKg: crownsPerKg(0.1),
      grainInventoryCostPerPerson: 0, grainEatenKgPerPerson: 0, grainSoldKgPerPerson: 0,
      grainReceiptsPerPerson: 0, grainSpendingPerPerson: 0, grainCostOfSalesPerPerson: 0, freightEarningsPerPerson: 0 };
    game.model.populationGroups[cell].push(group);
    game.model.cells[cell].population = people(game.model.cells[cell].population + count);
    projectGrainAccounts(game.model, [cell]);
    return group.id;
  }
  return { game, a: left, b: middle.id, c: right, resident };
}
const person = (game: Game, cell: number, id: number) => game.model.populationGroups[cell].find(g => g.id === id)!;
const cash = (game: Game) => game.model.cells.reduce((sum, cell) => sum + cell.cash, 0);
const storedKg = (game: Game) => game.model.cells.reduce((sum, cell) => sum + foodMassKg(cell.food), 0);
const eatenKg = (game: Game) => game.model.cells.reduce((sum, cell) => sum + foodMassKg(cell.foodUsed), 0);

test('a farm keeps and eats its own harvest with no buyer or money and earns no sales revenue', () => {
  const { game, b, resident } = villages();
  const old = resident(b, 'farmer', 0, 0);
  const month = step(game, [productionRule, storeFarmHarvestRule, ...mealRules]);
  const farmer = person(month, b, old);
  const harvest = foodMassKg(month.model.cells[b].foodMade);
  assert.ok(harvest > 18);
  near(farmer.grainEatenKgPerPerson!, 18);
  near(farmer.grainFromOwnStockKgPerPerson!, 18);
  near(farmer.grainStockKgPerPerson!, harvest - 18);
  near(farmer.grainSpendingPerPerson!, 0);
  near(farmer.grainReceiptsPerPerson!, 0);
  near(cash(month), 0);
});

test('a paid local meal credits the actual grower and the same adult with no cash cannot eat the surplus', () => {
  function table(wallet: number) {
    const { game, b, resident } = villages();
    const farmer = resident(b, 'farmer', 0, 54);
    const customer = resident(b, 'unemployed', wallet, 0, 2);
    const result = step(game, mealRules);
    near(storedKg(result) + eatenKg(result), storedKg(game));
    near(cash(result), wallet);
    return { farmer: person(result, b, farmer), customer: person(result, b, customer) };
  }
  const paid = table(1.8), empty = table(0), half = table(0.9);
  for (const [visit, kg, bill] of [[paid, 18, 1.8], [half, 9, 0.9], [empty, 0, 0]] as const) {
    near(visit.farmer.grainEatenKgPerPerson!, 18);
    near(visit.farmer.grainStockKgPerPerson!, 36 - kg);
    near(visit.customer.grainEatenKgPerPerson!, kg);
    near(visit.customer.grainFromOwnStockKgPerPerson!, 0);
    near(visit.farmer.grainReceiptsPerPerson!, bill);
    near(visit.farmer.wealth, bill);
    near(visit.customer.grainSpendingPerPerson!, bill);
  }
  assert.ok(paid.customer.wellbeing > empty.customer.wellbeing);
});

test('a limited harvest preserves the grower’s meal and shares the remaining grain among solvent customers', () => {
  const { game, b, resident } = villages();
  const farmer = resident(b, 'farmer', 0, 36);
  const customers = [resident(b, 'unemployed', 4, 0, 2), resident(b, 'carrier', 4, 0, 3)];
  const result = step(game, mealRules);
  near(person(result, b, farmer).grainEatenKgPerPerson!, 18);
  for (const id of customers) near(person(result, b, id).grainEatenKgPerPerson!, 9);
  near(person(result, b, farmer).wealth, 1.8);
  near(storedKg(result), 0);
  near(cash(result), cash(game));
});

test('a farmer short of grain buys only the missing 12 kg and reports only the 6 kg from their own granary', () => {
  const { game, b, resident } = villages();
  const smallholder = resident(b, 'farmer', 1.2, 6);
  const seller = resident(b, 'farmer', 0, 30, 2);
  const result = step(game, mealRules);
  const household = person(result, b, smallholder);
  near(household.grainEatenKgPerPerson!, 18);
  near(household.grainFromOwnStockKgPerPerson!, 6);
  near(household.grainSpendingPerPerson!, 1.2);
  near(person(result, b, seller).grainReceiptsPerPerson!, 1.2);
});

test('local customers buy from the cheaper grower and pay the next ask only when the cheaper granary runs out', () => {
  const { game, b, resident } = villages();
  const first = resident(b, 'farmer', 0, 27);
  const second = resident(b, 'farmer', 0, 54, 2);
  const customer = resident(b, 'unemployed', 3, 0, 3);
  const market = (firstPrice: number, secondPrice: number) => {
    const opening = structuredClone(game);
    person(opening, b, first).grainAskPerKg = crownsPerKg(firstPrice);
    person(opening, b, second).grainAskPerKg = crownsPerKg(secondPrice);
    return step(opening, mealRules);
  };
  const smallFarmCheaper = market(0.1, 0.2), largeFarmCheaper = market(0.2, 0.1);
  near(person(smallFarmCheaper, b, first).grainSoldKgPerPerson!, 9);
  near(person(smallFarmCheaper, b, second).grainSoldKgPerPerson!, 9);
  near(person(smallFarmCheaper, b, customer).grainSpendingPerPerson!, 2.7);
  near(person(largeFarmCheaper, b, first).grainSoldKgPerPerson!, 0);
  near(person(largeFarmCheaper, b, second).grainSoldKgPerPerson!, 18);
  near(person(largeFarmCheaper, b, customer).grainSpendingPerPerson!, 1.8);
  for (const result of [smallFarmCheaper, largeFarmCheaper]) {
    near(person(result, b, customer).grainEatenKgPerPerson!, 18);
    near(cash(result), 3);
  }
});

test('family grain or an allowance feeds a child without a wallet, while an unaffiliated adult gets no claim', () => {
  for (const support of ['grain', 'money']) {
    const { game, b, resident } = villages();
    const parent = resident(b, 'carrier', support === 'money' ? 3.6 : 0, support === 'grain' ? 36 : 0);
    const child = resident(b, 'child', 0, 0);
    const stranger = resident(b, 'unemployed', 0, 0, 2);
    if (support === 'money') resident(b, 'farmer', 0, 54, 3);
    const result = step(game, mealRules);
    near(person(result, b, parent).grainEatenKgPerPerson!, 18);
    near(person(result, b, child).grainEatenKgPerPerson!, 18);
    near(person(result, b, stranger).grainEatenKgPerPerson!, 0);
    near(cash(result), cash(game));
    near(storedKg(result) + eatenKg(result), storedKg(game));
  }
});

const order = (from: number, to: number, carrierCell: number, amountKg: number, price: number,
  freight: number, purpose: GrainOrder['purpose'] = 'meal'): GrainOrder =>
  ({ from, to, carrierCell, amountKg: kilograms(amountKg), pricePerKg: crownsPerKg(price),
    freightPerKg: crownsPerKg(freight), purpose });
const ship = (orders: GrainOrder[]): Rule => ({
  id: 'scenario.physical-grain-deliveries', phase: 'trade', direction: 'people-to-people', description: 'Neighbour orders.',
  run: ({ model }) => grainMarketEffects(model, orders),
});

test('a farmer, a customer without a farm and a freight carrier reconcile one delivered 18 kg order', () => {
  const { game, a, b, resident } = villages();
  const source = resident(a, 'farmer', 0, 36);
  const driver = resident(a, 'carrier', 0, 18, 2);
  const buyer = resident(b, 'unemployed', 2.7, 0, 3);
  const result = step(game, [...mealRules, ship([order(a, b, a, 18, 0.1, 0.05)])]);
  near(person(result, a, source).grainReceiptsPerPerson!, 1.8);
  near(person(result, a, driver).freightEarningsPerPerson!, 0.9);
  near(person(result, b, buyer).grainSpendingPerPerson!, 2.7);
  near(person(result, b, buyer).grainEatenKgPerPerson!, 18);
  near(cash(result), cash(game));
  near(storedKg(result) + eatenKg(result), storedKg(game));
  near(foodMassKg(result.foodShipments[0].amount), 18);
  near(result.foodShipments[0].paid!, 2.7);
  near(result.foodShipments[0].freightPaid!, 0.9);
});

test('one 12 kg cart filled at two farmers’ own asks charges for only the 12 kg actually carried', () => {
  const { game, a, b, resident } = villages();
  const cheap = resident(a, 'farmer', 0, 27);
  const dear = resident(a, 'farmer', 0, 54, 2);
  person(game, a, dear).grainAskPerKg = crownsPerKg(0.2);
  const carrier = resident(a, 'carrier', 0, 18, 3);
  const customer = resident(b, 'unemployed', 4, 0, 4);
  const marketOrder = { ...order(a, b, a, 12, 0.8, 0.05), useSellerQuotes: true };
  const result = step(game, [...mealRules, ship([marketOrder])]);
  near(person(result, a, cheap).grainReceiptsPerPerson!, 0.9);
  near(person(result, a, dear).grainReceiptsPerPerson!, 0.6);
  near(person(result, a, carrier).freightEarningsPerPerson!, 0.6);
  near(person(result, b, customer).grainSpendingPerPerson!, 2.1);
  near(person(result, b, customer).grainEatenKgPerPerson!, 12);
  near(result.foodShipments.reduce((sum, parcel) => sum + foodMassKg(parcel.amount), 0), 12);
  near(cash(result), cash(game));
});

test('carriers keep the paid purchase cost and can resell a parcel one edge further the following month', () => {
  const { game, a, b, c, resident } = villages();
  resident(a, 'farmer', 0, 54);
  const intermediary = resident(b, 'carrier', 3.6, 18, 2);
  const buyer = resident(c, 'unemployed', 4.5, 0, 3);
  const requests = ship([order(a, b, b, 36, 0.1, 0.05, 'resale'), order(b, c, b, 18, 0.2, 0.05)]);
  const first = step(game, [...mealRules, requests]);
  near(person(first, b, intermediary).grainStockKgPerPerson!, 36);
  near(person(first, b, intermediary).grainInventoryCostPerPerson!, 3.6);
  near(person(first, b, intermediary).freightEarningsPerPerson!, 0);
  near(person(first, c, buyer).grainEatenKgPerPerson!, 0);
  const second = step(deserialize(serialize(first)), [...mealRules, requests]);
  const trader = person(second, b, intermediary);
  near(person(second, c, buyer).grainEatenKgPerPerson!, 18);
  near(trader.grainEatenKgPerPerson!, 18);
  near(trader.grainReceiptsPerPerson!, 3.6);
  near(trader.grainCostOfSalesPerPerson!, 1.8);
  near(trader.freightEarningsPerPerson!, 0.9);
  near(trader.grainInventoryCostPerPerson!, 0);
  near(storedKg(second) + eatenKg(second) + eatenKg(first), storedKg(game));
  near(cash(second), cash(game));
});

test('one year of harvest, meals, sales and changes of population conserves owned grain and money each month', () => {
  let game = createAgrarianGame('a-year-of-grain', 12, 12, 12);
  const openingMoney = cash(game);
  for (let month = 1; month <= 12; month++) {
    const openingStock = storedKg(game);
    game = step(game);
    const harvest = game.model.cells.reduce((sum, cell) => sum + foodMassKg(cell.foodMade), 0);
    assert.ok(harvest > 0 && eatenKg(game) > 0);
    assert.ok(Math.abs(storedKg(game) + eatenKg(game) - openingStock - harvest) < 1e-6);
    assert.ok(Math.abs(cash(game) - openingMoney) < 1e-6);
    const groups = game.model.populationGroups.flat();
    assert.ok(groups.every(g => g.wealth >= 0 && (g.grainStockKgPerPerson ?? 0) >= 0));
    if (month === 6) game = deserialize(serialize(game));
  }
});
