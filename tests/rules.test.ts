import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/world';
import { step } from '../src/sim/engine';
import { clamp } from '../src/sim/math';
import { forecastBudget } from '../src/sim/policy';
import {
  consumptionRule, environmentRule, eventRule, financingRule, fiscalRule, marketRule,
  migrationCashRule, migrationRule, populationAggregationRule, populationCrimeRule,
  populationDemographicsRule, populationEmploymentRule, populationEnvironmentImpactRule,
  populationExperienceRules, populationStarvationRule, waterStressRecoveryRule,
  productionRule, manufacturingRule, outputRule, exportReceiptsRule, starvationReportRule, taxationRule, tradeRule,
} from '../src/sim/rules';
import { buildStepCache } from '../src/sim/step-cache';
import { CRIME_PRESSURE_CALIBRATION } from '../src/sim/population/crime';
import type { Effect, Game, Mapxel, MutableField, Rule } from '../src/sim/types';
import { crowns, crownsPerMonth, foodPrice, materialUnits, patrolHours, people, personMonths } from '../src/sim/units';

const tiny = () => createGame('rule-contract', 12, 12, 48);
const land = (g: Game) => g.model.cells.find(c => c.biome !== 'water')!;
const effects = (rule: Rule, g: Game, random = (_cell: number, _channel = '') => .5, lastEvents: Record<string, number> = {}) => rule.run({ model: g.model, random, lastEvents });
const delta = (all: Effect[], cell: number, field: MutableField) => {
  const found = all.find(e => e.kind === 'delta' && e.cell === cell && e.field === field);
  assert.ok(found && found.kind === 'delta', `Missing ${field} delta for cell ${cell}`);
  return found.amount;
};
const summedDelta = (all: Effect[], cell: number, field: MutableField) => all
  .filter((effect): effect is Extract<Effect, { kind: 'delta' }> =>
    effect.kind === 'delta' && effect.cell === cell && effect.field === field)
  .reduce((sum, effect) => sum + effect.amount, 0);
const near = (actual: number, expected: number, tolerance = 1e-7) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const outboundMigrants = (game: Game, from: number, draw: number) => effects(migrationRule, game, () => draw)
  .filter((effect): effect is Extract<Effect, { kind: 'population-transfer' }> =>
    effect.kind === 'population-transfer' && effect.from === from)
  .reduce((sum, effect) => sum + effect.amount, 0);
const expectedOutboundMigrants = (game: Game, from: number, samples = 400) => {
  let total = 0;
  for (let index = 0; index < samples; index += 1) {
    total += outboundMigrants(game, from, (index + 0.5) / samples);
  }
  return total / samples;
};
function settledQuarterlyMoves(game: Game) {
  const before = step(step(game, []), []);
  const acceptOffers: Rule = { ...migrationRule, run: context => migrationRule.run({ ...context, random: () => 0 }) };
  return step(before, [acceptOffers, migrationCashRule]).model.domesticMoves;
}
const employmentLosses = (all: Effect[]) => all
  .filter((effect): effect is Extract<Effect, { kind: 'population-transition' }> =>
    effect.kind === 'population-transition' && effect.transition.employed === false)
  .reduce((sum, effect) => sum + effect.amount, 0);
const setResidentWellbeing = (g: Game, cell: number, wellbeing: number) => {
  for (const group of g.model.populationGroups[cell]) group.wellbeing = wellbeing;
};
const environmentEffects = (g: Game) => [
  ...effects(environmentRule, g),
  ...effects(populationEnvironmentImpactRule, g),
];

test('production depends on workers, terrain, weather and Clean Air, with an explicit export receipt', () => {
  const g = tiny(), c = land(g), e = effects(productionRule, g);
  const localPeople = buildStepCache(g.model).peopleByCell[c.id];
  const farmers = localPeople.occupationCounts.agriculture;
  const arable = 400 * c.fertility * { plain: .86, hill: .45, forest: .36, city: .22, water: 0 }[c.biome];
  const food = Math.min(arable, farmers * .5) * (2100 + 1400 * c.fertility) / 12 / 18
    * localPeople.laborCapacity.agriculture / farmers * Math.min(1, c.soilWaterMm / 40)
    * (1 - c.pollution * .18) * (1 - c.waterStress * .6);
  near(delta(e, c.id, 'food'), food);
  near(delta(e, c.id, 'foodMade'), food);
  const dry = structuredClone(g); dry.model.cells[c.id].waterStress = .4;
  near(delta(effects(productionRule, dry), c.id, 'foodMade'), food * .76);
  c.foodMade = personMonths(food);
  const output = food * c.price + 1.6 * (
    localPeople.laborCapacity.manufacturing * 10
    + localPeople.laborCapacity.services * 9 * c.businessHealth
    + localPeople.laborCapacity.sports * (4 + c.sportsInterest * 7)
  );
  near(delta(effects(outputRule, g), c.id, 'output'), output - c.output);
  c.output = crownsPerMonth(output);
  assert.ok(effects(exportReceiptsRule, g).some(x => x.kind === 'transfer' && x.from === 'external' && x.to === c.id && Math.abs(x.amount - output * .65) < 1e-7));
  const clean = structuredClone(g); clean.model.policy.laws.cleanAir = true;
  assert.ok(delta(effects(manufacturingRule, clean), c.id, 'materials') < delta(effects(manufacturingRule, g), c.id, 'materials'));
  assert.ok(delta(effects(outputRule, clean), c.id, 'output') < delta(effects(outputRule, g), c.id, 'output'));
});

test('neighbor trade moves toward equal stock per resident and better roads increase the offer', () => {
  const g = tiny(), a = g.model.cells.find(c => c.biome !== 'water' && g.model.neighbors[c.id].length)!;
  const b = g.model.cells[g.model.neighbors[a.id][0]];
  for (const c of g.model.cells) if (c.biome !== 'water') c.food = personMonths(c.population);
  a.food = personMonths(3 * a.population);
  const offer = (game: Game) => effects(tradeRule, game).find(e => e.kind === 'trade' && e.resource === 'food' && e.from === a.id && e.to === b.id);
  const low = offer(g); assert.ok(low && low.kind === 'trade' && low.amount > 0);
  const highRoad = structuredClone(g); highRoad.model.cells[a.id].infrastructure = 1; highRoad.model.cells[b.id].infrastructure = 1;
  const high = offer(highRoad); assert.ok(high && high.kind === 'trade' && high.amount > low.amount);
  near(high.price, (a.price + b.price) / 2);
});

test('households consume available food, spoil leftovers and pay imports without minting cash', () => {
  const g = tiny(), c = land(g);
  c.food = personMonths(c.population * .5);
  c.materials = materialUnits(c.population * .4);
  const e = effects(consumptionRule, g);
  near(delta(e, c.id, 'food'), -c.food);
  near(delta(e, c.id, 'foodSecurity'), -.5);
  near(delta(e, c.id, 'foodUsed'), c.food - c.foodUsed);
  near(delta(e, c.id, 'materials'), -(c.population * .08 + c.materials * .12));
  const payment = e.find(x => x.kind === 'transfer' && x.from === c.id && x.to === 'external');
  assert.ok(payment && payment.kind === 'transfer');
  near(payment.amount, c.population * (1.6 + c.cash / c.population * .04) + c.output * .09);
  const next = step(g, [consumptionRule]);
  near(next.model.cells[c.id].food, 0);
  near(next.model.cells[c.id].foodSecurity, .5);
});

test('scarcity raises food prices and lowers business health in the market rule', () => {
  const fed = tiny(), c = land(fed);
  c.foodUsed = personMonths(c.population);
  c.food = personMonths(c.population);
  c.foodSecurity = 1;
  const short = structuredClone(fed);
  short.model.cells[c.id].foodUsed = personMonths(0);
  short.model.cells[c.id].food = personMonths(0);
  short.model.cells[c.id].foodSecurity = .4;
  const a = effects(marketRule, fed), b = effects(marketRule, short);
  assert.ok(delta(b, c.id, 'price') > delta(a, c.id, 'price'));
  assert.ok(delta(b, c.id, 'businessHealth') < delta(a, c.id, 'businessHealth'));
  near(delta(b, c.id, 'price'), .14 * (clamp(1 + 1.3 + .6 * 1.8, .55, 4.5) - c.price));
});

test('food price controls separate posted prices from the local scarcity signal', () => {
  const g = tiny(), c = land(g);
  c.foodSecurity = .25;
  c.foodUsed = personMonths(c.population * .25);
  c.food = personMonths(0);
  const free = step(g, [marketRule]);
  const controlled = structuredClone(g);
  controlled.model.policy.laws.foodPriceControls = true;
  const capped = step(controlled, [marketRule]);
  assert.ok(free.model.cells[c.id].price > 1);
  near(capped.model.cells[c.id].price, 1);
  near(capped.model.cells[c.id].scarcityPrice, free.model.cells[c.id].scarcityPrice);
  assert.ok(capped.model.cells[c.id].scarcityPrice > capped.model.cells[c.id].price);
});

test('tax collection is cash-capped, while the fiscal forecast uses measured output', () => {
  const g = tiny(), c = land(g);
  c.cash = crowns(1);
  c.output = crownsPerMonth(1000);
  const due = Math.min(c.cash, c.output * (.7 * g.model.policy.incomeTax + .3 * g.model.policy.businessTax));
  const e = effects(taxationRule, g);
  assert.ok(e.some(x => x.kind === 'transfer' && x.from === c.id && x.to === 'treasury' && x.amount === due));
  const expected = g.model.cells.filter(x => x.biome !== 'water').reduce((s, x) => s + Math.min(x.cash, x.output * (.7 * g.model.policy.incomeTax + .3 * g.model.policy.businessTax)), 0);
  const next = step(g, [taxationRule]);
  near(next.model.budget.revenue, expected);
  assert.ok(forecastBudget(g.model).revenue > expected);
  near(next.model.treasury - g.model.treasury, expected);
});
test('cash exhausted to floating-point precision never requests a negative tax transfer', () => {
  const g = tiny(), c = land(g);
  c.cash = crowns(-1e-14);
  const payment = effects(taxationRule, g).find(e => e.kind === 'transfer' && e.from === c.id);
  assert.ok(payment && payment.kind === 'transfer');
  assert.equal(payment.amount, 0);
});

test('financing borrows only up to the remaining debt limit', () => {
  const g = tiny(), population = g.initial.population;
  g.model.treasury = crowns(0);
  g.model.debt = crowns(population * 30 - 10);
  const financed = step(g, [financingRule]);
  near(financed.model.budget.borrowed, 10);
  near(financed.model.debt, population * 30);
});

test('fiscal payments share scarce cash proportionally', () => {
  const fiscal = tiny();
  fiscal.model.treasury = crowns(100);
  fiscal.model.externalCash = crowns(1e12);
  const forecast = forecastBudget(fiscal.model);
  const paid = step(fiscal, [fiscalRule]);
  near(paid.model.budget.funding, 100 / forecast.spending);
  near(paid.model.budget.spending, 100);
  near(paid.model.treasury, 0, 1e-5);
});

test('fiscal surplus above operating reserves repays debt with an explicit cash transfer', () => {
  const g = tiny(), reserve = g.initial.population * 6;
  g.model.debt = crowns(reserve * 2);
  const forecast = forecastBudget(g.model);
  g.model.treasury = crowns(reserve + forecast.spending + forecast.interest + reserve);
  const totalCash = g.model.treasury + g.model.externalCash + g.model.cells.reduce((sum, c) => sum + c.cash, 0);
  const paid = step(g, [fiscalRule]);
  near(paid.model.debt, g.model.debt - reserve);
  near(paid.model.treasury, reserve);
  near(paid.model.budget.interest, forecast.interest);
  near(paid.model.treasury + paid.model.externalCash + paid.model.cells.reduce((sum, c) => sum + c.cash, 0), totalCash, .001);
});

test('floating-point exhausted treasury never requests negative fiscal transfers', () => {
  const g = tiny();
  g.model.treasury = crowns(-1e-12);
  const proposed = effects(fiscalRule, g).filter((effect): effect is Extract<Effect, { kind: 'transfer' | 'repayDebt' }> =>
    effect.kind === 'transfer' || effect.kind === 'repayDebt');
  assert.ok(proposed.every(effect => effect.amount >= 0));
});

test('environment separates autonomous place dynamics from resident impacts', () => {
  const base = tiny(), c = land(base);
  const changedWorld = (edit: (cell: Mapxel, game: Game) => void, field: MutableField) => {
    const variant = structuredClone(base); edit(variant.model.cells[c.id], variant);
    return summedDelta(environmentEffects(variant), c.id, field)
      - summedDelta(environmentEffects(base), c.id, field);
  };
  assert.ok(changedWorld((cell) => { cell.foodSecurity = .2; }, 'health') < 0);
  assert.ok(changedWorld((_, g) => { g.model.policy.spending.health = 1; }, 'health') > 0);
  assert.ok(changedWorld((_, g) => { g.model.policy.laws.cleanAir = true; }, 'pollution') < 0);

  const residentApproval = (edit: (game: Game) => void) => {
    const variant = structuredClone(base); edit(variant);
    return step(variant, [
      environmentRule,
      populationEnvironmentImpactRule,
      ...populationExperienceRules,
      populationAggregationRule,
    ]).model.cells[c.id].approval;
  };
  const baselineApproval = residentApproval(() => {});
  assert.ok(residentApproval(g => { g.model.policy.incomeTax = .6; }) < baselineApproval);
  assert.ok(residentApproval(g => { g.model.policy.laws.publicAssembly = false; }) < baselineApproval);

  const projected = new Set(['employment', 'happiness', 'approval', 'children', 'seniors']);
  assert.ok(environmentEffects(base).every(effect =>
    effect.kind !== 'delta' || !projected.has(effect.field)));
  assert.ok(!environmentEffects(base).some(effect =>
    effect.kind === 'delta' && effect.field === 'crime'));
});

test('crime pressure emerges from resident circumstances and policy rather than cached employment', () => {
  const base = tiny(), c = land(base);
  const crimeDelta = (game: Game) => delta(effects(populationCrimeRule, game), c.id, 'crime');
  c.patrolHours = patrolHours(c.population * 0.6);
  const baseline = crimeDelta(base);
  const baselineUnemployment = 1 - buildStepCache(base.model).peopleByCell[c.id].employmentRate;

  const noPolice = structuredClone(base);
  noPolice.model.cells[c.id].patrolHours = patrolHours(0);
  assert.ok(crimeDelta(noPolice) > baseline,
    'less policing should allow more resident crime pressure to reach the world');

  const unemployed = structuredClone(base);
  for (const group of unemployed.model.populationGroups[c.id]) {
    if (group.lifeStage === 'adult') group.employed = false;
  }
  const unemploymentShare = 1 - buildStepCache(unemployed.model).peopleByCell[c.id].employmentRate;
  const expectedOneMonthIncrease = CRIME_PRESSURE_CALIBRATION.monthlyConvergence
    * CRIME_PRESSURE_CALIBRATION.penaltyAtFullUnemploymentShare
    * (unemploymentShare - baselineUnemployment);
  near(crimeDelta(unemployed) - baseline, expectedOneMonthIncrease);

  const distressed = structuredClone(base);
  for (const group of distressed.model.populationGroups[c.id]) {
    group.wealth = 0;
    if (group.lifeStage === 'adult') group.employed = false;
  }
  assert.ok(crimeDelta(distressed) > baseline,
    'poorer, unemployed resident groups should create more crime pressure');

  const staleAggregate = structuredClone(base);
  staleAggregate.model.cells[c.id].employment = 0;
  near(crimeDelta(staleAggregate), baseline);
});

test('a wage floor reduces viable service firms and actual group employment according to local payroll capacity', () => {
  const baseline = tiny(), c = land(baseline);
  const ruled = structuredClone(baseline);
  ruled.model.policy.minimumWage = 4;
  assert.ok(delta(effects(marketRule, ruled), c.id, 'businessHealth') < delta(effects(marketRule, baseline), c.id, 'businessHealth') - .03,
    'service firms with insufficient receipts contract');

  const baselineLosses = employmentLosses(effects(populationEmploymentRule, baseline));
  const ruledEffects = effects(populationEmploymentRule, ruled);
  const ruledLosses = employmentLosses(ruledEffects);
  assert.ok(ruledLosses > baselineLosses,
    `the wage floor should eliminate more actual jobs: ${baselineLosses} → ${ruledLosses}`);
  assert.ok(ruledEffects.some(effect => effect.kind === 'population-transition'
    && effect.transition.employed === false
    && effect.evidence?.parents?.includes('policy:minimumWage')),
  'job-loss evidence links back to the ruling');
});

test('industrial workers create pollution pressure that reaches neighbors and Clean Air reduces it', () => {
  const base = tiny();
  const source = base.model.cells.find(c => c.biome !== 'water' && base.model.neighbors[c.id].length >= 2)!;
  const neighborId = base.model.neighbors[source.id][0];
  const industrial = structuredClone(base);
  for (const group of industrial.model.populationGroups[source.id]) {
    if (group.lifeStage === 'adult') {
      group.occupation = 'manufacturing';
      group.employed = true;
    }
  }
  assert.ok(summedDelta(environmentEffects(industrial), neighborId, 'pollution') >
    summedDelta(environmentEffects(base), neighborId, 'pollution') + .001);
  const controlled = structuredClone(industrial);
  controlled.model.policy.laws.cleanAir = true;
  let untreated = step(industrial, [environmentRule, populationEnvironmentImpactRule]);
  let treated = step(controlled, [environmentRule, populationEnvironmentImpactRule]);
  assert.ok(treated.model.cells[neighborId].pollution < untreated.model.cells[neighborId].pollution);
  untreated = step(untreated, [environmentRule, populationEnvironmentImpactRule]);
  treated = step(treated, [environmentRule, populationEnvironmentImpactRule]);
  assert.ok(treated.model.cells[neighborId].health > untreated.model.cells[neighborId].health);
});

test('severe local food deprivation causes population deaths and reports the severe component', () => {
  const g = tiny(), c = land(g);
  c.foodSecurity = .35;
  const severeDeaths = c.population * .008 * .5 ** 2;
  near(delta(effects(starvationReportRule, g), c.id, 'starvationDeaths'), severeDeaths);
  const fedControl = structuredClone(g);
  fedControl.model.cells[c.id].foodSecurity = 1;
  const deprived = step(g, [populationStarvationRule, starvationReportRule]);
  const fedOnce = step(fedControl, [populationStarvationRule, starvationReportRule]);
  near(deprived.model.cells[c.id].starvationDeaths, severeDeaths);
  assert.ok(deprived.model.cells[c.id].population < fedOnce.model.cells[c.id].population - severeDeaths);
  const fed = structuredClone(deprived);
  fed.model.cells[c.id].foodSecurity = 1;
  near(delta(effects(starvationReportRule, fed), c.id, 'starvationDeaths'), -severeDeaths);
  near(step(fed, [populationStarvationRule, starvationReportRule]).model.cells[c.id].starvationDeaths, 0);
});

test('natural demographics remain people-to-people without writing starvation reports', () => {
  const g = tiny(), c = land(g);
  c.foodSecurity = .1;
  assert.ok(!effects(populationDemographicsRule, g).some(effect =>
    effect.kind === 'delta' && effect.field === 'starvationDeaths'));
});

test('moving adults take a proportional share of local reserves and free movement affects their willingness to leave', () => {
  const g = tiny(), a = g.model.cells.find(c => c.biome !== 'water' && g.model.neighbors[c.id].length)!;
  const b = g.model.cells[g.model.neighbors[a.id][0]];
  setResidentWellbeing(g, a.id, .1);
  setResidentWellbeing(g, b.id, .9);

  const moves = settledQuarterlyMoves(g).filter(move => move.from === a.id);
  assert.ok(moves.length > 0);
  for (const move of moves) near(move.cashPaid, move.count * a.cash / a.population);

  const closed = structuredClone(g);
  closed.model.policy.laws.freeMovement = false;
  const openExpected = expectedOutboundMigrants(g, a.id);
  const restrictedExpected = expectedOutboundMigrants(closed, a.id);
  assert.ok(openExpected > 0);
  assert.ok(restrictedExpected < openExpected * .2,
    `movement restrictions should sharply reduce expected flow: ${openExpected} → ${restrictedExpected}`);
});

test('migration follows local earning opportunities when other conditions match', () => {
  const g = tiny(), a = g.model.cells.find(c => c.biome !== 'water' && g.model.neighbors[c.id].length)!;
  const b = g.model.cells[g.model.neighbors[a.id][0]];
  for (const c of [a, b]) Object.assign(c, {
    population: people(200),
    cash: crowns(8000),
    employment: .9,
    foodSecurity: 1,
    price: foodPrice(1),
  });
  setResidentWellbeing(g, a.id, .65);
  setResidentWellbeing(g, b.id, .65);
  a.output = crownsPerMonth(400);
  b.output = crownsPerMonth(1600);
  assert.ok(expectedOutboundMigrants(g, a.id) > 0, 'workers move out of the lower-opportunity place');
});

test('migration does not request negative savings transfers from a cash-depleted cell', () => {
  const g = tiny(), a = g.model.cells.find(c => c.biome !== 'water' && g.model.neighbors[c.id].length)!;
  const b = g.model.cells[g.model.neighbors[a.id][0]];
  a.cash = crowns(-1e-14);
  setResidentWellbeing(g, a.id, .1);
  setResidentWellbeing(g, b.id, .9);
  const moves = settledQuarterlyMoves(g).filter(move => move.from === a.id);
  assert.ok(moves.length > 0);
  assert.ok(moves.every(move => move.count > 0 && move.cashPerPerson === 0 && move.cashPaid === 0));
});

test('high food costs or shortages raise outward migration pressure', () => {
  const g = tiny();
  const b = g.model.cells.find(c => c.biome !== 'water' && g.model.neighbors[c.id].length)!;
  for (const id of [b.id, ...g.model.neighbors[b.id]]) {
    const cell = g.model.cells[id];
    if (cell.biome !== 'water') {
      Object.assign(cell, { cash: crowns(8000), foodSecurity: 1, price: foodPrice(1) });
      setResidentWellbeing(g, id, .65);
    }
  }
  const baseline = expectedOutboundMigrants(g, b.id);

  const expensive = structuredClone(g);
  expensive.model.cells[b.id].price = foodPrice(5);
  const costlyFlow = expectedOutboundMigrants(expensive, b.id);

  const hungry = structuredClone(g);
  hungry.model.cells[b.id].foodSecurity = 0;
  const hungryFlow = expectedOutboundMigrants(hungry, b.id);

  assert.ok(costlyFlow > baseline, `higher local prices should increase outward pressure: ${baseline} → ${costlyFlow}`);
  assert.ok(hungryFlow > baseline, `local hunger should increase outward pressure: ${baseline} → ${hungryFlow}`);
});

test('property threshold events are deterministic structured observations with no state effects', () => {
  const g = tiny(); g.model.tick = 10;
  const selected = land(g);
  selected.crime = .57;
  selected.pollution = .4;
  selected.foodSecurity = .8;
  selected.waterStress = .7;
  selected.happiness = .5;
  selected.health = .2;
  const noRandom = () => { throw new Error('threshold events must not draw randomness'); };
  const world = effects(eventRule, g, noRandom);
  const events = world.filter((effect): effect is Extract<Effect, { kind: 'event' }> => effect.kind === 'event');
  const byProperty = new Map(events.map(effect => [effect.event.property, effect.event]));

  assert.equal(events.length, 6);
  assert.equal(world.length, events.length, 'event monitoring must not emit world-state effects');
  assert.deepEqual(byProperty.get('society.crime'), {
    place: selected.name,
    property: 'society.crime',
    value: .57,
    level: 'CRITICAL',
    message: `Safety penalty from crime pressure in ${selected.name} is above 50% (57% measured).`,
  });
  assert.equal(byProperty.get('environment.pollution')?.level, 'WARNING');
  assert.equal(byProperty.get('economy.foodSecurity')?.level, 'WARNING');
  assert.equal(byProperty.get('environment.waterStress')?.level, 'CRITICAL');
  assert.equal(byProperty.get('society.happiness')?.level, 'WARNING');
  assert.equal(byProperty.get('health.access')?.level, 'CRITICAL');

  const lastEvents = Object.fromEntries(events.map(effect => [effect.key, g.model.tick]));
  assert.equal(effects(eventRule, g, noRandom, lastEvents).length, 0,
    'a persistent threshold alert repeats only after its deterministic cooldown');

  const recovering = structuredClone(g);
  const recovery = effects(waterStressRecoveryRule, recovering);
  near(delta(recovery, selected.id, 'waterStress'), -.245);
});
