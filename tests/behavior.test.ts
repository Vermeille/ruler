import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { eventRule } from '../src/sim/rules';
import { personMonths } from '../src/sim/units';
import { createGame } from '../src/sim/world';
import {
  assertLocalRipple,
  compareBehavior,
  formatLocalBehaviorRun,
  localBehaviorDeltas,
  localBehaviorValue,
  recordBehaviorBaseline,
  type BehaviorLocalMetric,
  type BehaviorRun,
} from './behavior-harness';
import { writeBehaviorReport, type BehaviorReportEntry } from './behavior-report';

// One shared initial world and control trajectory make small/large changes directly comparable.
const base = createGame('behavior-baseline', 12, 12, 12);
const baseline = recordBehaviorBaseline(base);
const land = base.model.cells.filter(cell => cell.biome !== 'water');
const focal = land.find(cell => base.model.neighbors[cell.id].length >= 2)!;
const localRegion = [focal.id, ...base.model.neighbors[focal.id]];
const report: BehaviorReportEntry[] = [];
test.after(() => writeBehaviorReport(report));

function runBehavior(nudge: (game: ReturnType<typeof createGame>) => void): BehaviorRun {
  return compareBehavior(base, baseline, nudge);
}

function loseFood(retained: number) {
  return (game: ReturnType<typeof createGame>) => {
    for (const id of localRegion) {
      const cell = game.model.cells[id];
      cell.food = personMonths(cell.food * retained);
    }
  };
}

function changeInfrastructure(amount: number) {
  return (game: ReturnType<typeof createGame>) => {
    for (const id of localRegion) {
      game.model.cells[id].infrastructure = Math.min(1, game.model.cells[id].infrastructure + amount);
    }
  };
}

function changeWellbeing(amount: number) {
  return (game: ReturnType<typeof createGame>) => {
    for (const group of game.model.populationGroups[focal.id]) {
      group.wellbeing = Math.max(0, group.wellbeing - amount);
    }
  };
}

function reportRun(
  name: string,
  run: BehaviorRun,
  cellIds: readonly number[],
  label: string,
  metrics: readonly BehaviorLocalMetric[],
): void {
  report.push({ name, run, scope: { cellIds, label, metrics } });
}

const foodSmall = runBehavior(loseFood(.93));
const foodLarge = runBehavior(loseFood(0));
const pollutionSmall = runBehavior(game => {
  game.model.cells[focal.id].pollution = Math.min(1, game.model.cells[focal.id].pollution + .08);
});
const pollutionLarge = runBehavior(game => {
  game.model.cells[focal.id].pollution = Math.min(1, game.model.cells[focal.id].pollution + .75);
});
const infrastructureSmall = runBehavior(changeInfrastructure(.08));
const infrastructureLarge = runBehavior(changeInfrastructure(.4));
const wellbeingSmall = runBehavior(changeWellbeing(.03));
const wellbeingLarge = runBehavior(changeWellbeing(.25));

const foodMetrics = ['food', 'foodSecurity', 'price', 'happiness', 'approval', 'starvationDeaths', 'output'] as const;
const pollutionMetrics = ['pollution', 'health', 'residentHealth', 'happiness', 'approval'] as const;
const infrastructureMetrics = ['infrastructure', 'output', 'wealth', 'employment'] as const;
const wellbeingMetrics = ['happiness', 'approval', 'crime', 'population'] as const;

function peakMagnitude(run: BehaviorRun, cellIds: readonly number[], metric: BehaviorLocalMetric): number {
  return Math.max(...localBehaviorDeltas(run, cellIds, metric).map(Math.abs));
}

function diagnostic(run: BehaviorRun, cellIds: readonly number[], label: string, metrics: readonly BehaviorLocalMetric[]): string {
  return formatLocalBehaviorRun(run, cellIds, label, metrics);
}

test('small local food nudge: a 7% reserve loss is absorbed or adapted to', t => {
  reportRun('Food reserves · small (7% loss)', foodSmall, localRegion, `Affected region (${localRegion.length} cells)`, foodMetrics);

  const stockDeltas = localBehaviorDeltas(foodSmall, localRegion, 'food');
  const initialLoss = Math.abs(stockDeltas[0]);
  const finalLoss = Math.abs(stockDeltas.at(-1)!);
  assert.ok(initialLoss > 0, 'The small intervention must be visible in local food stocks');
  assert.ok(finalLoss < initialLoss,
    `Food stocks should move back toward the control trajectory over the year; ${diagnostic(foodSmall, localRegion, 'affected region', foodMetrics)}`);
  assert.ok(finalLoss < initialLoss * 0.05,
    `The region should replace at least 95% of a small reserve loss within a year; ${diagnostic(foodSmall, localRegion, 'affected region', foodMetrics)}`);

  t.diagnostic(diagnostic(foodSmall, localRegion, 'affected region', foodMetrics));
});

test('large local food nudge: complete reserve depletion is replenished without scarcity', t => {
  reportRun('Food reserves · large (100% loss)', foodLarge, localRegion, `Affected region (${localRegion.length} cells)`, foodMetrics);

  const stockDeltas = localBehaviorDeltas(foodLarge, localRegion, 'food');
  assert.ok(Math.abs(stockDeltas[0]) > 300,
    `The intervention should remove the entire local reserve and remain visible after one month; ${diagnostic(foodLarge, localRegion, 'affected region', foodMetrics)}`);
  assert.ok(Math.abs(stockDeltas.at(-1)!) < Math.abs(stockDeltas[0]) * 0.05,
    `Farming and trade should replace at least 95% of the initial reserve gap within a year; ${diagnostic(foodLarge, localRegion, 'affected region', foodMetrics)}`);
  assertLocalRipple(foodLarge, localRegion, 'foodSecurity', deltas => Math.max(...deltas.map(Math.abs)) < 1e-4,
    'Even complete local stock depletion should not reduce food access while production replenishes monthly needs');
  assertLocalRipple(foodLarge, localRegion, 'price', deltas => Math.max(...deltas.map(Math.abs)) < 1e-4,
    'The reserve shock should not raise prices if local production and trade prevent scarcity');

  t.diagnostic(diagnostic(foodLarge, localRegion, 'affected region', foodMetrics));
});

test('small local pollution nudge: an 8-point increase reaches residents and shows damping', t => {
  reportRun('Pollution · small (+0.08)', pollutionSmall, [focal.id], `Cell ${focal.id}`, pollutionMetrics);

  assertLocalRipple(pollutionSmall, [focal.id], 'pollution', deltas => deltas.some(delta => delta >= 0.01),
    'The local environment must retain a measurable trace of the nudge');
  assertLocalRipple(pollutionSmall, [focal.id], 'health', deltas => deltas.some(delta => delta <= -0.0005),
    'Pollution must lower local health access');
  assertLocalRipple(pollutionSmall, [focal.id], 'residentHealth', deltas => deltas.some(delta => delta < 0),
    'The health-access loss must reach residents over the year');

  t.diagnostic(diagnostic(pollutionSmall, [focal.id], `Cell ${focal.id}`, pollutionMetrics));
});

test('large local pollution nudge: a 75-point increase causes a sustained health shock', t => {
  reportRun('Pollution · large (+0.75)', pollutionLarge, [focal.id], `Cell ${focal.id}`, pollutionMetrics);

  const pollutionDeltas = localBehaviorDeltas(pollutionLarge, [focal.id], 'pollution');
  const healthDeltas = localBehaviorDeltas(pollutionLarge, [focal.id], 'health');
  const residentHealthDeltas = localBehaviorDeltas(pollutionLarge, [focal.id], 'residentHealth');
  assert.ok(pollutionDeltas[0] > 0.5,
    `The large shock must remain visible after one month; ${diagnostic(pollutionLarge, [focal.id], `Cell ${focal.id}`, pollutionMetrics)}`);
  assert.ok(healthDeltas[0] < -0.005,
    `Pollution should reduce health access before resident health changes; ${diagnostic(pollutionLarge, [focal.id], `Cell ${focal.id}`, pollutionMetrics)}`);
  assert.ok(residentHealthDeltas.at(-1)! < -0.005,
    `Sustained health-access loss should reach residents within a year; ${diagnostic(pollutionLarge, [focal.id], `Cell ${focal.id}`, pollutionMetrics)}`);
  assert.ok(peakMagnitude(pollutionLarge, [focal.id], 'residentHealth') > peakMagnitude(pollutionSmall, [focal.id], 'residentHealth'),
    'The larger pollution shock should cause a larger resident-health response');

  t.diagnostic(diagnostic(pollutionLarge, [focal.id], `Cell ${focal.id}`, pollutionMetrics));
});

test('small local infrastructure nudge: an 8-point improvement raises output', t => {
  reportRun('Infrastructure · small (+0.08)', infrastructureSmall, localRegion, `Affected region (${localRegion.length} cells)`, infrastructureMetrics);

  const relativeOutputGains = infrastructureSmall.perturbed.map((frame, index) => {
    const baselineOutput = localBehaviorValue(infrastructureSmall.baseline[index], localRegion, 'output');
    const changedOutput = localBehaviorValue(frame, localRegion, 'output');
    return baselineOutput > 0 ? (changedOutput - baselineOutput) / baselineOutput : 0;
  });
  assert.ok(Math.max(...relativeOutputGains) >= .005,
    `An 8-point regional infrastructure improvement should raise monthly output by at least 0.5%; gains=[${relativeOutputGains.map(value => `${(value * 100).toFixed(2)}%`).join(', ')}]`);

  t.diagnostic(diagnostic(infrastructureSmall, localRegion, `Affected region (${localRegion.length} cells)`, infrastructureMetrics));
});

test('large local infrastructure nudge: a 40-point improvement shows saturation and output scaling', t => {
  reportRun('Infrastructure · large (+0.40)', infrastructureLarge, localRegion, `Affected region (${localRegion.length} cells)`, infrastructureMetrics);

  const relativeGains = (run: BehaviorRun) => run.perturbed.map((frame, index) => {
    const baselineOutput = localBehaviorValue(run.baseline[index], localRegion, 'output');
    const changedOutput = localBehaviorValue(frame, localRegion, 'output');
    return baselineOutput > 0 ? (changedOutput - baselineOutput) / baselineOutput : 0;
  });
  const smallPeak = Math.max(...relativeGains(infrastructureSmall));
  const largePeak = Math.max(...relativeGains(infrastructureLarge));
  assert.ok(largePeak > smallPeak,
    `A larger local infrastructure change should produce a larger output response; small=${(smallPeak * 100).toFixed(2)}%, large=${(largePeak * 100).toFixed(2)}%`);

  t.diagnostic(`${diagnostic(infrastructureLarge, localRegion, `Affected region (${localRegion.length} cells)`, infrastructureMetrics)}\nOutput response scaling: small peak ${(smallPeak * 100).toFixed(2)}%, large peak ${(largePeak * 100).toFixed(2)}%`);
});

test('small local wellbeing nudge: a 0.03 loss recovers during the year', t => {
  reportRun('Wellbeing · small (-0.03)', wellbeingSmall, [focal.id], `Cell ${focal.id}`, wellbeingMetrics);

  const deltas = localBehaviorDeltas(wellbeingSmall, [focal.id], 'happiness');
  const peak = Math.max(...deltas.map(Math.abs));
  const finalQuarter = deltas.slice(-3).reduce((sum, delta) => sum + Math.abs(delta), 0) / 3;
  assert.ok(peak >= 0.02,
    `The local wellbeing nudge should create a visible response; ${diagnostic(wellbeingSmall, [focal.id], `Cell ${focal.id}`, wellbeingMetrics)}`);
  assert.ok(finalQuarter < peak * 0.5,
    `Local wellbeing should recover at least half its peak loss by the final quarter; ${diagnostic(wellbeingSmall, [focal.id], `Cell ${focal.id}`, wellbeingMetrics)}`);
  assert.ok(peakMagnitude(wellbeingSmall, [focal.id], 'population') < 0.1,
    `The small wellbeing nudge should stay below a meaningful population response; ${diagnostic(wellbeingSmall, [focal.id], `Cell ${focal.id}`, wellbeingMetrics)}`);

  t.diagnostic(diagnostic(wellbeingSmall, [focal.id], `Cell ${focal.id}`, wellbeingMetrics));
});

test('large local wellbeing nudge: a 0.25 loss tests deep recovery and secondary effects', t => {
  reportRun('Wellbeing · large (-0.25)', wellbeingLarge, [focal.id], `Cell ${focal.id}`, wellbeingMetrics);

  const deltas = localBehaviorDeltas(wellbeingLarge, [focal.id], 'happiness');
  const peak = Math.max(...deltas.map(Math.abs));
  assert.ok(peak >= 0.1,
    `A large wellbeing shock should create a substantial local response; ${diagnostic(wellbeingLarge, [focal.id], `Cell ${focal.id}`, wellbeingMetrics)}`);
  assert.ok(peak > peakMagnitude(wellbeingSmall, [focal.id], 'happiness'),
    'The large wellbeing nudge should exceed the small nudge response');
  assert.ok(peakMagnitude(wellbeingLarge, [focal.id], 'population') >= 0.5,
    `The large wellbeing shock should cross into a visible local population response; ${diagnostic(wellbeingLarge, [focal.id], `Cell ${focal.id}`, wellbeingMetrics)}`);

  t.diagnostic(diagnostic(wellbeingLarge, [focal.id], `Cell ${focal.id}`, wellbeingMetrics));
});

test('threshold events are deterministic structured observations, not state changes', () => {
  const below = structuredClone(base);
  below.model.cells[focal.id].crime = 0.34;
  const belowThreshold = step(below, [eventRule]);
  assert.equal(belowThreshold.causes.some(cause => cause.event?.property === 'society.crime'), false);

  const warning = structuredClone(base);
  warning.model.cells[focal.id].crime = 0.49;
  const warningGame = step(warning, [eventRule]);
  const warningEvent = warningGame.causes.find(cause => cause.event?.property === 'society.crime')?.event;
  assert.ok(warningEvent);
  assert.deepEqual(warningEvent, {
    place: focal.name,
    property: 'society.crime',
    value: 0.49,
    level: 'WARNING',
    message: `Safety penalty from crime pressure in ${focal.name} is above 35% (49% measured).`,
  });

  const critical = structuredClone(base);
  critical.model.cells[focal.id].crime = 0.57;
  const criticalGame = step(critical, [eventRule]);
  const criticalEvent = criticalGame.causes.find(cause => cause.event?.property === 'society.crime')?.event;
  assert.deepEqual(criticalEvent, {
    place: focal.name,
    property: 'society.crime',
    value: 0.57,
    level: 'CRITICAL',
    message: `Safety penalty from crime pressure in ${focal.name} is above 50% (57% measured).`,
  });
  assert.equal(criticalGame.model.cells[focal.id].crime, 0.57,
    'Recording a threshold alert must not change the measured simulation property');
});
