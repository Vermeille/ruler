import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/world';
import { step, assertModel } from '../src/sim/engine';
import { debtLimit, enact } from '../src/sim/policy';
import { summarize } from '../src/sim/math';
import { defaultRules } from '../src/sim/rules';
import { livedApprovalRule } from '../src/sim/population/experience';
import type { Action, Game, Rule, Summary } from '../src/sim/types';
import { crowns } from '../src/sim/units';

// Extreme scenarios are stress tests for causal mechanisms, not predictions that every harsh
// policy package must produce one predetermined catastrophe.
const rules = defaultRules.filter(rule => rule.id !== 'stories.events');
const seeds = ['alder-42', 'marlow'];
const services = ['health', 'education', 'police', 'infrastructure', 'welfare', 'culture', 'environment'] as const;
const tax = (rate: number): Action[] => [
  { type: 'tax', tax: 'incomeTax', rate },
  { type: 'tax', tax: 'businessTax', rate },
];
const spend = (amount: number): Action[] => services.map(service => ({ type: 'spending', service, amount }));
const subsidy = (sector: 'sports' | 'manufacturing'): Action => ({
  type: 'subsidy', sector, amount: 3, scope: { kind: 'national' },
});
type Frame = Summary & { revenue: number; funding: number };

function run(initial: Game, months = 48, activeRules: readonly Rule[] = rules): { game: Game; frames: Frame[] } {
  let game = initial;
  const frames: Frame[] = [];
  for (let i = 0; i < months; i++) {
    game = step(game, activeRules);
    assertModel(game.model);
    frames.push({
      ...summarize(game.model),
      revenue: game.model.budget.revenue / game.initial.population,
      funding: game.model.budget.funding,
    });
  }
  return { game, frames };
}

const scenario = (seed: string, actions: Action[] = [], months = 48) => run(
  actions.length ? enact(createGame(seed, 12, 12, months), actions) : createGame(seed, 12, 12, months),
  months,
);
const last = (frames: Frame[]) => frames.at(-1)!;
const lateRevenue = (frames: Frame[]) => frames.slice(-12)
  .reduce((sum, frame) => sum + frame.revenue, 0) / 12;

test('maximum tax plus no police or welfare depletes reserves, worsens safety, and reaches opinion through lived conditions', () => {
  const withoutLivedApproval = rules.filter(rule => rule !== livedApprovalRule);
  for (const seed of seeds) {
    const opening = createGame(seed, 12, 12, 48);
    const orders = enact(opening, [
      ...tax(.65),
      { type: 'spending', service: 'police', amount: 0 },
      { type: 'spending', service: 'welfare', amount: 0 },
    ]);
    const ordinary = run(opening).frames, treated = run(orders).frames;
    const baseline = last(ordinary), punitive = last(treated);

    assert.ok(punitive.wealth < 2, `${seed}: private reserves are nearly exhausted`);
    assert.ok(punitive.crime > baseline.crime + .08, `${seed}: weak safety nets and depleted reserves raise crime`);
    assert.ok(punitive.employment < baseline.employment - .05, `${seed}: the labor market weakens`);
    const wellbeingLoss = baseline.happiness - punitive.happiness;
    const approvalLoss = baseline.approval - punitive.approval;
    assert.ok(wellbeingLoss > .04, `${seed}: prolonged hardship is felt by residents`);
    assert.ok(approvalLoss > 0 && Math.abs(ordinary[0].approval - treated[0].approval) < approvalLoss / 10,
      `${seed}: the public response grows as the experience of hardship persists`);
    assert.ok(punitive.funding > .99, `${seed}: the result is not caused by an unfunded public budget`);

    // Keep migration, assembly preferences and the whole economic crisis in both controls.
    const ordinaryControl = last(run(opening, 48, withoutLivedApproval).frames);
    const treatedControl = last(run(orders, 48, withoutLivedApproval).frames);
    const controlWellbeingLoss = ordinaryControl.happiness - treatedControl.happiness;
    assert.ok(Math.abs(controlWellbeingLoss - wellbeingLoss) < .001, `${seed}: the same hardship persists`);
    assert.ok(Math.abs(ordinaryControl.approval - treatedControl.approval) < approvalLoss * .05,
      `${seed}: cutting the response to lived conditions removes at least 95% of the opinion difference`);
  }
});

test('maximum taxes with maximum service promises incur debt but suppress crime', () => {
  for (const seed of seeds) {
    const baseline = last(scenario(seed).frames);
    const maximal = last(scenario(seed, [...tax(.65), ...spend(2)]).frames);
    const withoutHealth = last(scenario(seed, [...tax(.65), ...spend(2),
      { type: 'spending', service: 'health', amount: 0 }]).frames);
    assert.ok(maximal.debt > baseline.population * 28, `${seed}: borrowing reaches its principal limit`);
    assert.ok(maximal.funding < .4, `${seed}: promises are rationed`);
    assert.ok(maximal.health > baseline.health, `${seed}: the combined tax and spending package still improves health`);
    assert.ok(maximal.health > withoutHealth.health + .1,
      `${seed}: health spending contributes over ten points compared with the same tax and other service promises`);
    assert.ok(maximal.crime < baseline.crime - .02, `${seed}: police and welfare still suppress crime`);
    assert.ok(maximal.foodSecurity > .9, `${seed}: fiscal stress does not imply famine`);
  }
});

test('zero taxes and zero services preserve more private wealth but degrade health and safety', () => {
  for (const seed of seeds) {
    const baseline = last(scenario(seed).frames);
    const minimal = last(scenario(seed, [...tax(0), ...spend(0)]).frames);
    assert.equal(minimal.revenue, 0);
    assert.equal(minimal.debt, 0, `${seed}: no public promises require borrowing`);
    assert.ok(minimal.wealth > baseline.wealth, `${seed}: more wealth remains private`);
    assert.ok(minimal.health < baseline.health - .1, `${seed}: public health deteriorates`);
    assert.ok(minimal.pollution > baseline.pollution + .05, `${seed}: environmental upkeep disappears`);
    assert.ok(minimal.crime > baseline.crime + .05, `${seed}: no policing or welfare raises crime`);
  }
});

test('both ends of the tax range have distinct fiscal failures', () => {
  for (const seed of seeds) {
    const noTax = scenario(seed, tax(0));
    const moderate = scenario(seed, tax(.45));
    const maximum = scenario(seed, tax(.65));
    assert.equal(lateRevenue(noTax.frames), 0);
    assert.ok(last(noTax.frames).funding < .1 && last(noTax.frames).debt > 0,
      `${seed}: zero revenue cannot sustain promised services`);
    assert.ok(maximum.frames[0].revenue > moderate.frames[0].revenue,
      `${seed}: the high rate initially collects more`);
    assert.ok(lateRevenue(maximum.frames) < lateRevenue(moderate.frames) - .1,
      `${seed}: the high rate eventually collects less after the economy responds`);
    assert.ok(last(maximum.frames).wealth < last(moderate.frames).wealth,
      `${seed}: high tax exhausts more private cash`);
  }
});

test('industrial support plus neglected health and environment worsens pollution and illness', () => {
  for (const seed of seeds) {
    const industrial = last(scenario(seed, [subsidy('manufacturing')]).frames);
    const neglected = last(scenario(seed, [
      subsidy('manufacturing'),
      { type: 'spending', service: 'health', amount: 0 },
      { type: 'spending', service: 'environment', amount: 0 },
    ]).frames);

    assert.ok(neglected.pollution > industrial.pollution + .05, `${seed}: environmental neglect raises pollution`);
    assert.ok(neglected.health < industrial.health - .1, `${seed}: health deteriorates materially`);
    assert.ok(neglected.happiness < industrial.happiness - .015, `${seed}: illness reaches lived wellbeing`);
    assert.ok(neglected.output < industrial.output * .97, `${seed}: the unhealthy economy also produces less`);
  }
});

test('stacked industry grants use credit while it lasts and ration services when it runs out', () => {
  for (const seed of seeds) {
    const opening = createGame(seed, 12, 12, 48);
    const grants = [subsidy('sports'), subsidy('manufacturing')];
    const ordinary = last(run(opening).frames);
    const financed = last(run(enact(opening, grants)).frames);
    assert.ok(financed.funding > .95, `${seed}: a government with credit can meet its commitments`);
    assert.ok(financed.debt - ordinary.debt > debtLimit(opening.model) / 2,
      `${seed}: the grants use more than half of opening borrowing capacity over the mandate`);

    // Both governments inherit the same exhausted line of credit and spent reserves.
    const constrained = structuredClone(opening);
    constrained.model.debt = debtLimit(constrained.model);
    constrained.model.externalCash = crowns(constrained.model.externalCash + constrained.model.treasury);
    constrained.model.treasury = crowns(0);
    constrained.initial = summarize(constrained.model);
    constrained.history[0].summary = constrained.initial;
    const baseline = last(run(constrained).frames);
    const distortedRun = run(enact(constrained, grants));
    const distorted = last(distortedRun.frames);
    const worstFood = Math.min(...distortedRun.frames.map(frame => frame.foodSecurity));

    assert.ok(distorted.funding < .7, `${seed}: large subsidies compete with other public spending`);
    assert.ok(distorted.funding < baseline.funding, `${seed}: the same inherited debt covers more services without the grants`);
    assert.ok(distorted.pollution > baseline.pollution + .1, `${seed}: the industrial shift has environmental costs`);
    assert.ok(distorted.health < baseline.health - .02, `${seed}: those costs reach health`);
    assert.ok(worstFood > .9, `${seed}: sector distortion need not become famine; worst food security was ${worstFood}`);
  }
});
