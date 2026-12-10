import assert from 'node:assert/strict';
import { step, assertModel } from '../src/sim/engine';
import { summarize } from '../src/sim/math';
import { defaultRules } from '../src/sim/rules';
import {
  SUMMARY_METRIC_TEMPORAL_KIND,
  SUMMARY_METRIC_UNIT_TAGS,
  type Game,
  type SimulationEvent,
  type Summary,
} from '../src/sim/types';
import { UNIT_DISPLAY_NAMES } from '../src/sim/units';

export const BEHAVIOR_MONTHS = 12;
export const behaviorRules = defaultRules;

export type BehaviorMetric = keyof Summary;
export type BehaviorLocalMetric = Exclude<BehaviorMetric, 'treasury' | 'debt'>
  | 'residentHealth' | 'infrastructure';
export type BehaviorMapMetric = BehaviorLocalMetric;
export type BehaviorFrame = Readonly<{
  month: number;
  summary: Summary;
  causes: readonly string[];
  events: readonly BehaviorTriggeredEvent[];
  map: readonly BehaviorMapCell[];
}>;
export type BehaviorTriggeredEvent = SimulationEvent & Readonly<{
  cells: readonly number[];
}>;
export type BehaviorMapCell = Readonly<{
  id: number;
  x: number;
  y: number;
  biome: string;
  population: number;
  approval: number;
  happiness: number;
  crime: number;
  foodSecurity: number;
  employment: number;
  education: number;
  wealth: number;
  price: number;
  pollution: number;
  health: number;
  residentHealth: number;
  infrastructure: number;
  output: number;
  food: number;
  starvationDeaths: number;
}>;
export type MetricResponse = Readonly<{
  metric: BehaviorMetric;
  deltas: readonly number[];
  peak: number;
  peakDelta: number;
  peakMonth: number;
  cumulative: number;
  firstVisibleMonth: number | null;
  signChanges: number;
  tailToPeak: number;
  classification: 'silent' | 'damped' | 'persistent' | 'amplifying' | 'oscillating';
}>;

export type BehaviorRun = Readonly<{
  baseline: readonly BehaviorFrame[];
  perturbed: readonly BehaviorFrame[];
  responses: Readonly<Record<BehaviorMetric, MetricResponse>>;
}>;

export function localBehaviorValue(
  frame: BehaviorFrame,
  cellIds: readonly number[],
  metric: BehaviorLocalMetric,
): number {
  const selected = frame.map.filter(cell => cellIds.includes(cell.id));
  if (metric === 'population' || metric === 'output' || metric === 'food' || metric === 'starvationDeaths') {
    return selected.reduce((sum, cell) => sum + cell[metric], 0);
  }
  const population = selected.reduce((sum, cell) => sum + cell.population, 0);
  if (population <= 0) return 0;
  return selected.reduce((sum, cell) => sum + cell[metric] * cell.population, 0) / population;
}

export function localBehaviorDeltas(
  run: BehaviorRun,
  cellIds: readonly number[],
  metric: BehaviorLocalMetric,
): number[] {
  const baseline = run.baseline.map(frame => localBehaviorValue(frame, cellIds, metric));
  const numericalNoise = Number.EPSILON * Math.max(1e-9, ...baseline.map(Math.abs)) * 8;
  return run.perturbed.map((frame, index) => {
    return localBehaviorValue(frame, cellIds, metric) - baseline[index];
  }).map(delta => Math.abs(delta) <= numericalNoise ? 0 : delta);
}

export function assertLocalRipple(
  run: BehaviorRun,
  cellIds: readonly number[],
  metric: BehaviorLocalMetric,
  predicate: (deltas: readonly number[]) => boolean,
  message: string,
): void {
  const deltas = localBehaviorDeltas(run, cellIds, metric);
  const unit = metric === 'residentHealth' || metric === 'infrastructure'
    ? UNIT_DISPLAY_NAMES.index
    : UNIT_DISPLAY_NAMES[SUMMARY_METRIC_UNIT_TAGS[metric]];
  assert.ok(predicate(deltas), `${message}; cells=[${cellIds.join(', ')}], metric=${metric}, `
    + `deltas=[${deltas.map(value => value.toPrecision(3)).join(', ')}], unit=${unit}`);
}

export function formatLocalBehaviorRun(
  run: BehaviorRun,
  cellIds: readonly number[],
  label: string,
  metrics: readonly BehaviorLocalMetric[],
): string {
  return `Local impact · ${label}\n` + metrics.map(metric => {
    const deltas = localBehaviorDeltas(run, cellIds, metric);
    const unit = metric === 'residentHealth' || metric === 'infrastructure'
      ? UNIT_DISPLAY_NAMES.index
      : UNIT_DISPLAY_NAMES[SUMMARY_METRIC_UNIT_TAGS[metric]];
    const label = metric === 'crime' ? 'safety-need penalty from crime pressure' : metric;
    return `${label}: [${deltas.map(value => `${value.toPrecision(3)} ${unit}`).join(', ')}]`;
  }).join('\n');
}

export function cumulativeUnit(metric: BehaviorMetric): string {
  const unit = UNIT_DISPLAY_NAMES[SUMMARY_METRIC_UNIT_TAGS[metric]];
  switch (SUMMARY_METRIC_TEMPORAL_KIND[metric]) {
    case 'rate': return unit.replace(/\/month$/, '');
    case 'period-total': return unit;
    case 'snapshot': return `${unit}·months`;
  }
}

const METRICS = [
  'approval', 'happiness', 'crime', 'foodSecurity', 'population', 'wealth',
  'employment', 'pollution', 'output', 'health', 'education', 'price',
  'treasury', 'debt', 'food', 'starvationDeaths',
] as const satisfies readonly BehaviorMetric[];

function trajectory(initial: Game): BehaviorFrame[] {
  let game = structuredClone(initial);
  const frames: BehaviorFrame[] = [];
  for (let month = 1; month <= BEHAVIOR_MONTHS; month += 1) {
    game = step(game, behaviorRules);
    assertModel(game.model);
    frames.push({
      month,
      summary: summarize(game.model),
      causes: game.causes.map(cause => cause.rule),
      events: game.causes
        .filter(cause => cause.tick === game.model.tick && cause.event)
        .map(cause => ({ ...cause.event!, cells: cause.cells })),
      map: game.model.cells.map((cell, id) => {
        const groups = game.model.populationGroups[id];
        const residentCount = groups.reduce((sum, group) => sum + group.count, 0);
        return {
          id: cell.id, x: cell.x, y: cell.y, biome: cell.biome,
          population: cell.population,
          approval: cell.approval, happiness: cell.happiness, crime: cell.crime,
          foodSecurity: cell.foodSecurity, employment: cell.employment, education: cell.education,
          wealth: cell.cash / Math.max(cell.population, 1e-12), price: cell.price,
          pollution: cell.pollution, health: cell.health,
          residentHealth: residentCount > 0
            ? groups.reduce((sum, group) => sum + group.count * group.health, 0) / residentCount
            : 0,
          infrastructure: cell.infrastructure, output: cell.output,
          food: cell.food, starvationDeaths: cell.starvationDeaths,
        };
      }),
    });
  }
  return frames;
}

export function recordBehaviorBaseline(initial: Game): readonly BehaviorFrame[] {
  return trajectory(initial);
}

function responseFor(
  metric: BehaviorMetric,
  baseline: readonly BehaviorFrame[],
  perturbed: readonly BehaviorFrame[],
): MetricResponse {
  const deltas = perturbed.map((frame, index) => frame.summary[metric] - baseline[index].summary[metric]);
  const magnitudes = deltas.map(Math.abs);
  const peak = Math.max(...magnitudes);
  const peakIndex = peak === 0 ? -1 : magnitudes.indexOf(peak);
  const peakMonth = peakIndex < 0 ? 0 : peakIndex + 1;
  const peakDelta = peakIndex < 0 ? 0 : deltas[peakIndex];
  const scale = Math.max(1e-9, ...baseline.map(frame => Math.abs(frame.summary[metric])));
  const visible = scale * 1e-6;
  const first = magnitudes.findIndex(value => value > visible);
  const nonzeroSigns = deltas.filter(value => Math.abs(value) > visible).map(Math.sign);
  const signChanges = nonzeroSigns.slice(1)
    .filter((sign, index) => sign !== nonzeroSigns[index]).length;
  const tail = magnitudes.slice(-3).reduce((sum, value) => sum + value, 0) / 3;
  const early = magnitudes.slice(0, 3).reduce((sum, value) => sum + value, 0) / 3;
  const tailToPeak = peak === 0 ? 0 : tail / peak;

  let classification: MetricResponse['classification'];
  if (peak <= visible) classification = 'silent';
  else if (signChanges >= 2) classification = 'oscillating';
  else if (tailToPeak < .35) classification = 'damped';
  else if (tail > Math.max(visible, early) * 1.5 && peakMonth >= 7) classification = 'amplifying';
  else classification = 'persistent';

  return {
    metric,
    deltas,
    peak,
    peakDelta,
    peakMonth,
    cumulative: deltas.reduce((sum, value) => sum + value, 0),
    firstVisibleMonth: first < 0 ? null : first + 1,
    signChanges,
    tailToPeak,
    classification,
  };
}

export function compareBehavior(
  initial: Game,
  baseline: readonly BehaviorFrame[],
  nudge: (game: Game) => void,
): BehaviorRun {
  const perturbedInitial = structuredClone(initial);
  nudge(perturbedInitial);
  const perturbed = trajectory(perturbedInitial);
  const responses = Object.fromEntries(
    METRICS.map(metric => [metric, responseFor(metric, baseline, perturbed)]),
  ) as Record<BehaviorMetric, MetricResponse>;
  return { baseline, perturbed, responses };
}

export function assertBehaviorTriggered(
  run: BehaviorRun,
  rule: string,
  message = `Expected behavior rule ${rule} to trigger`,
): void {
  assert.ok(run.perturbed.some(frame => frame.causes.includes(rule)), message);
}

export function assertRipple(
  run: BehaviorRun,
  metric: BehaviorMetric,
  predicate: (response: MetricResponse) => boolean,
  message: string,
): void {
  const response = run.responses[metric];
  assert.ok(predicate(response), `${message}; ${metric} deltas=[${response.deltas.map(v => v.toPrecision(3)).join(', ')}], `
    + `unit=${UNIT_DISPLAY_NAMES[SUMMARY_METRIC_UNIT_TAGS[metric]]}, classification=${response.classification}`);
}

export function formatBehaviorRun(run: BehaviorRun): string {
  return METRICS
    .filter(metric => run.responses[metric].classification !== 'silent')
    .map(metric => {
      const r = run.responses[metric];
      const unit = UNIT_DISPLAY_NAMES[SUMMARY_METRIC_UNIT_TAGS[metric]];
      return `${metric}: ${r.classification}, largest monthly Δ=${r.peakDelta.toPrecision(3)} ${unit} `
        + `(|Δ|=${r.peak.toPrecision(3)}) at month ${r.peakMonth}, `
        + `integrated Δ=${r.cumulative.toPrecision(3)} ${cumulativeUnit(metric)}, `
        + `first visible month=${r.firstVisibleMonth ?? '-'}`;
    })
    .join('\n');
}
