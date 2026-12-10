import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { enact } from '../src/sim/policy';
import { foreignJobRule, departingSavingsRule, monthlyOverseasJobLeads } from '../src/sim/population/border';
import { populationCrimeRule } from '../src/sim/population/crime';
import { assemblyApprovalRule, livedApprovalRule, wellbeingNeedRules } from '../src/sim/population/experience';
import { financialComfortRule, financialStrainRule, householdPsychologyRules, householdSavingRule, reserveMemoryRule } from '../src/sim/population/household-budget';
import { archetypeAt } from '../src/sim/population/archetypes';
import { deserialize, serialize } from '../src/sim/save';
import type { Game, Rule } from '../src/sim/types';
import { crowns, crownsPerPerson, crownsPerPersonMonth, foodPrice, people } from '../src/sim/units';
import { createGame } from '../src/sim/world';

function households(seed = 'household-memory', savings = 16) {
  const game = createGame(seed, 12, 12, 72);
  const port = game.model.foreignMarket.port;
  for (const cell of game.model.cells) {
    const groups = game.model.populationGroups[cell.id];
    if (!groups.length) continue;
    const adult = groups.find(g => g.lifeStage === 'adult' && g.employed)!;
    game.model.populationGroups[cell.id] = [{ ...adult, count: cell.population, income: 6, wealth: savings,
      usualReserves: savings, financialStrain: 0, wellbeing: 0.75 }];
    cell.cash = crowns(cell.population * savings);
  }
  // Large matched cohorts resolve small differences in willingness to search.
  const cell = game.model.cells[port], cohort = game.model.populationGroups[port][0];
  cell.population = people(10_000); cell.cash = crowns(savings * cell.population); cohort.count = cell.population;
  return game;
}

const groupAtPort = (game: Game) => game.model.populationGroups[game.model.foreignMarket.port][0];
const tax = (game: Game, rate: number) => enact(game, { type: 'tax', tax: 'incomeTax', rate });
function run(game: Game, months: number, rules: readonly Rule[] = householdPsychologyRules) {
  for (let month = 0; month < months; month++) game = step(game, rules);
  return game;
}

// Hold gross pay and the delivered services fixed, as an employer paying a fixed salary would.
const residentResponses = [...wellbeingNeedRules, ...householdPsychologyRules, livedApprovalRule, assemblyApprovalRule];

test('equal take-home pay gives equal lived experience under different statutory tax rates', () => {
  const start = households('review-paid-no-tax');
  let lower = tax(start, 0.25), higher = tax(start, 0.5);
  for (const group of lower.model.populationGroups.flat()) group.income = 8;
  for (const group of higher.model.populationGroups.flat()) group.income = 12;

  for (let month = 1; month <= 12; month++) {
    lower = step(lower, residentResponses);
    higher = step(higher, residentResponses);
    const a = groupAtPort(lower), b = groupAtPort(higher);
    assert.equal(a.income * 0.75, 6);
    assert.equal(b.income * 0.5, 6);
    assert.deepEqual([a.wealth, a.usualReserves, a.financialStrain, a.wellbeing, a.approval],
      [b.wealth, b.usualReserves, b.financialStrain, b.wellbeing, b.approval]);
  }
  for (const game of [lower, higher]) {
    game.model.foreignMarket = { ...game.model.foreignMarket, netPay: crownsPerPersonMonth(9),
      fare: crownsPerPerson(3), monthlyOfferChance: 0.8 };
  }
  const abroad = (game: Game) => step(game, [foreignJobRule, departingSavingsRule]).model.diaspora;
  assert.ok(abroad(lower) > 0);
  assert.equal(abroad(lower), abroad(higher));
});

test('a retired resident with no taxable earnings experiences no direct tax grievance', () => {
  const start = createGame('review-paid-no-tax', 12, 12);
  const group = start.model.populationGroups.flat().find(person => person.lifeStage === 'senior')!;
  group.income = 0;
  const after = (rate: number) => run(tax(start, rate), 1, residentResponses)
    .model.populationGroups.flat().find(person => person.id === group.id)!;
  const low = after(0.20), high = after(0.65);
  assert.equal(low.wealth, high.wealth);
  assert.equal(low.wellbeing, high.wellbeing);
  assert.equal(low.approval, high.approval);
});

test('a crime report follows an observed loss of reserves and never shortcuts through either tax order', () => {
  let game = households('crime-ledger', 10);
  const port = game.model.foreignMarket.port, resident = groupAtPort(game);
  game.model.tick = 2; // The following step records quarterly evidence.
  resident.usualReserves = 13;
  resident.income = 1;
  game.model.cells[port].crime = 0;
  game.model.cells[port].price = foodPrice(2);
  game = enact(game, [
    { type: 'tax', tax: 'incomeTax', rate: 0.65 },
    { type: 'tax', tax: 'businessTax', rate: 0.65 },
  ]);
  const next = step(game, [householdSavingRule, populationCrimeRule]);
  const loss = next.causes.find(cause => cause.rule === householdSavingRule.id && cause.cells.includes(port));
  const report = next.causes.find(cause => cause.rule === populationCrimeRule.id && cause.cells.includes(port));
  assert.ok(loss && report);
  const [incomeOrder, businessOrder] = game.actionLog;
  assert.ok(loss.parents.includes(incomeOrder.causeId));
  assert.ok(report.observations.some(observation => observation.group === resident.id && observation.field === 'wealth'));
  assert.ok(report.parents.includes(loss.id));
  assert.ok(!report.parents.includes(incomeOrder.causeId) && !report.parents.includes(businessOrder.causeId));
});

test('nine independent needs close the same tenth of the weighted satisfaction gap in one month', () => {
  const game = households('independent-needs', 7);
  const group = groupAtPort(game), place = game.model.cells[game.model.foreignMarket.port];
  place.price = foodPrice(2); place.foodSecurity = 0.7;
  const weights = archetypeAt(game.model.seed, group.archetype).needs;
  const buffer = 7 / 35;
  const needs = {
    food: 0.7 + 0.08 * buffer - 0.12 * (1 - buffer),
    income: Math.min(1, (group.income * (1 - game.model.policy.incomeTax) + 7 * 0.08) / 12),
    employment: 1, health: group.health, safety: 1 - place.crime,
    housing: 1 - place.population / 20_000, education: place.education, environment: 1 - place.pollution,
    culture: Math.min(1, 0.5 + game.model.policy.spending.culture * game.model.budget.funding),
  };
  const keys = Object.keys(needs) as (keyof typeof needs)[];
  const average = keys.reduce((sum, need) => sum + needs[need] * weights[need], 0)
    / keys.reduce((sum, need) => sum + weights[need], 0);
  const expected = group.wellbeing + (average - group.wellbeing) * 0.1;
  assert.equal(wellbeingNeedRules.length, keys.length);
  assert.ok(Math.abs(groupAtPort(step(game, wellbeingNeedRules)).wellbeing - expected) < 1e-12);
});

test('approval follows lost financial comfort with a delay, with no change in approval if the discomfort path is removed', () => {
  const base = households('approval-after-loss');
  const comfortable = structuredClone(base), distressed = structuredClone(base);
  groupAtPort(comfortable).wellbeing = 0.75;
  groupAtPort(distressed).wellbeing = 0.25;
  const afterOneMonth = (game: Game) => groupAtPort(step(game, [livedApprovalRule])).approval;
  // Half a wellbeing scale, 55% sensitivity, and 8% monthly adjustment give 2.2 opinion points.
  assert.ok(Math.abs(afterOneMonth(comfortable) - afterOneMonth(distressed) - 0.022) < 1e-12);

  const rules = [...householdPsychologyRules, livedApprovalRule];
  const low = tax(base, 0.2), high = tax(base, 0.65);
  const lowFirst = groupAtPort(step(low, rules)), highFirst = groupAtPort(step(high, rules));
  assert.ok(highFirst.wealth < lowFirst.wealth && highFirst.wellbeing < lowFirst.wellbeing);
  assert.equal(lowFirst.approval, highFirst.approval);
  const lowLater = groupAtPort(run(low, 12, rules)), highLater = groupAtPort(run(high, 12, rules));
  assert.ok(highLater.approval < lowLater.approval);
  const noComfort = rules.filter(rule => rule !== financialComfortRule);
  const protectedLow = groupAtPort(run(low, 12, noComfort)), protectedHigh = groupAtPort(run(high, 12, noComfort));
  assert.equal(protectedLow.approval, protectedHigh.approval);
  assert.equal(protectedHigh.wealth, highLater.wealth);
  assert.equal(protectedHigh.financialStrain, highLater.financialStrain);
});

test('services influence opinion through their delivery and assembly rights through personal civic values', () => {
  const base = households('rights-and-services');
  for (const service of Object.keys(base.model.policy.spending) as (keyof typeof base.model.policy.spending)[]) {
    base.model.policy.spending[service] = 0;
  }
  const port = base.model.foreignMarket.port;
  const response = (game: Game) => groupAtPort(run(game, 6, residentResponses));
  const unfunded = structuredClone(base);
  unfunded.model.budget.funding = 0;
  assert.equal(response(base).approval, response(unfunded).approval);
  const poorSchools = structuredClone(base);
  poorSchools.model.cells[port].education = 0;
  assert.ok(response(poorSchools).approval < response(base).approval);
  const assemblyEffect = (preference: number) => {
    const free = structuredClone(base);
    groupAtPort(free).attitudes.civicLiberty = preference;
    const restricted = enact(free, { type: 'law', law: 'publicAssembly', enabled: false });
    return response(free).approval - response(restricted).approval;
  };
  assert.equal(assemblyEffect(0), 0);
  assert.ok(assemblyEffect(0.9) > assemblyEffect(0.2));

  const civic = groupAtPort(base);
  civic.attitudes.civicLiberty = 0.9;
  civic.approval = 0.505;
  const restricted = enact(base, { type: 'law', law: 'publicAssembly', enabled: false });
  const ledger = step(restricted, [assemblyApprovalRule]).causes;
  const testimony = ledger.find(cause => cause.rule === assemblyApprovalRule.id && cause.cells.includes(port));
  assert.ok(testimony && testimony.parents.includes(restricted.actionLog[0].causeId));
  assert.ok(testimony.observations.some(observation => observation.group === civic.id && observation.field === 'civicLiberty'));
});

test('a tax change passes through savings and remembered losses before it changes comfort', () => {
  for (const seed of ['household-memory', 'estuary', 'granite']) {
    const start = households(seed), high = tax(start, 0.65), low = tax(start, 0.2);
    assert.deepEqual(groupAtPort(high), groupAtPort(low), 'enacting a tax order leaves the household’s state intact at enactment');
    let a = low, b = high;
    for (let month = 1; month <= 12; month++) {
      a = step(a, householdPsychologyRules); b = step(b, householdPsychologyRules);
      const comfortable = groupAtPort(a), pressed = groupAtPort(b);
      assert.equal(comfortable.income, pressed.income);
      assert.ok(comfortable.wealth > pressed.wealth);
      assert.equal(comfortable.financialStrain, 0);
      assert.ok(pressed.financialStrain > 0 && pressed.wellbeing < comfortable.wellbeing);
    }
    const noAppraisal = run(high, 12, householdPsychologyRules.filter(rule => rule !== financialStrainRule));
    assert.equal(groupAtPort(noAppraisal).wealth, groupAtPort(b).wealth);
    assert.equal(groupAtPort(noAppraisal).wellbeing, groupAtPort(low).wellbeing);
  }
});

test('the same cash loss hurts more with a smaller cushion, and the same reserves feel different after a loss', () => {
  const evaluate = (usual: number, current: number) => {
    const game = households('same-loss', usual);
    groupAtPort(game).wealth = current;
    return groupAtPort(run(game, 1, [reserveMemoryRule, financialStrainRule, financialComfortRule]));
  };
  const small = evaluate(10, 5), large = evaluate(100, 95), steady = evaluate(5, 5);
  assert.ok(Math.abs(small.financialStrain - 10 * large.financialStrain) < 1e-10);
  assert.ok(small.wellbeing < large.wellbeing);
  assert.equal(steady.financialStrain, 0);
  assert.ok(steady.wellbeing > small.wellbeing);
});

test('equally paid, equally solvent people seek more offers after sustained discomfort; the fare and destination still matter', () => {
  const start = households('job-search', 32);
  const worried = run(tax(start, 0.65), 24), calm = run(tax(start, 0.2), 24);
  for (const game of [worried, calm]) {
    game.model.policy.incomeTax = 0.2;
    game.model.foreignMarket = { ...game.model.foreignMarket, netPay: crownsPerPersonMonth(9),
      fare: crownsPerPerson(3), monthlyOfferChance: 0.8 };
    for (const group of game.model.populationGroups.flat()) { group.income = 6; group.wealth = 20; }
  }
  const cross = (game: Game) => step(game, [foreignJobRule, departingSavingsRule]).model.diaspora;
  const leads = (game: Game) => monthlyOverseasJobLeads(game.model, groupAtPort(game));
  assert.ok(leads(worried) > leads(calm));
  assert.ok(cross(worried) > cross(calm), 'only the history of wellbeing differs in the decision inputs');
  const unattractive = structuredClone(worried);
  unattractive.model.foreignMarket.netPay = crownsPerPersonMonth(1);
  assert.equal(leads(unattractive), leads(worried));
  assert.equal(cross(unattractive), 0);
  const noFare = structuredClone(worried);
  for (const group of noFare.model.populationGroups.flat()) group.wealth = 0;
  assert.equal(leads(noFare), leads(worried));
  assert.equal(cross(noFare), 0);
});

test('after reserves are restored, strain fades over several months and the history replays from a save', () => {
  const game = run(tax(households('relief'), 0.65), 12);
  const before = groupAtPort(game).financialStrain;
  for (const group of game.model.populationGroups.flat()) group.wealth = group.usualReserves + 1;
  const rules = [reserveMemoryRule, financialStrainRule];
  const first = run(game, 1, rules), later = run(first, 9, rules);
  assert.ok(groupAtPort(first).financialStrain > 0 && groupAtPort(first).financialStrain < before);
  assert.ok(groupAtPort(later).financialStrain < before * 0.03);
  assert.deepEqual(run(deserialize(serialize(first)), 9, rules), later);
  const vintage = JSON.parse(serialize(first)); vintage.version = 5;
  for (const group of vintage.model.populationGroups.flat()) { delete group.usualReserves; delete group.financialStrain; }
  const migrated = groupAtPort(deserialize(JSON.stringify(vintage)));
  assert.equal(migrated.usualReserves, migrated.wealth);
  assert.equal(migrated.financialStrain, 0);
});
