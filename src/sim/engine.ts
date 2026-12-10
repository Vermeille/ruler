import { createPhaseCausality } from './causality/provenance';
import { ageGrainRoutes } from './grain-routes';
import { deepFreeze, randomAt } from './math';
import { recordMonth } from './history';
import { settleEstates } from './agrarian-demography';
import { writeMonthlyNews } from './narrative';
import { defaultRules, rulesFor } from './rules';
import { mergePopulation } from './population/merge';
import { recordDomesticMove } from './population/domestic-moves';
import { planPopulation, settlePopulation } from './population/settlement';
import { assertRuleDirection, assertRuleEffects } from './rule-direction';
import {
  applyAccumulatedDeltas,
  planResourceSettlement,
  settleResourceEffect,
} from './settlement/resources';
import { buildStepCache } from './step-cache';
import { projectGrainAccounts, resetGrainMonth } from './grain-accounts';
import { recordGrainShipment } from './grain-routes';
import { assertModel } from './validation/model';
import { crowns, incidents, millimetres, patrolHours, people, personMonths } from './units';
import {
  PHASES,
  type DeepReadonly,
  type Effect,
  type Game,
  type Model,
  type Phase,
  type Rule,
  type StepCache,
} from './types';

export { recordCause } from './causality/provenance';
export { assertModel } from './validation/model';

type Proposal = { rule: string; effect: Effect };
type PopulationEffect = Extract<Effect, {
  kind: 'population-transfer' | 'population-transition' | 'population-state' | 'population-delta'
}>;

const TRUSTED_RULES = new Set<Rule>([...defaultRules, ...rulesFor({ society: 'foundations' }), ...rulesFor({ society: 'agrarian' })]);

const phaseOrder = new Map<Phase, number>(PHASES.map((phase, index) => [phase, index]));
interface PhasePlan { readonly phase: Phase; readonly rules: readonly Rule[] }
const compiled = new WeakMap<readonly Rule[], readonly PhasePlan[]>();

export function orderRules(rules: readonly Rule[]): Rule[] {
  const byId = new Map<string, Rule>();
  for (const rule of rules) {
    if (byId.has(rule.id)) throw new Error('Rule IDs must be unique.');
    if (!phaseOrder.has(rule.phase)) throw new Error(`Unknown phase: ${rule.phase}`);
    assertRuleDirection(rule);
    byId.set(rule.id, rule);
  }
  const roots = [...rules].sort((a, b) => phaseOrder.get(a.phase)! - phaseOrder.get(b.phase)!
    || a.id.localeCompare(b.id));
  const ordered: Rule[] = [];
  const visiting = new Set<string>(), done = new Set<string>();
  type Frame = { rule: Rule; parents: readonly string[]; next: number };
  const stack: Frame[] = [];
  function enter(rule: Rule) {
    visiting.add(rule.id);
    stack.push({ rule, parents: rule.after ? [...rule.after].sort() : [], next: 0 });
  }
  for (const root of roots) {
    if (done.has(root.id)) continue;
    enter(root);
    while (stack.length) {
      const current = stack[stack.length - 1], rule = current.rule;
      if (current.next === current.parents.length) {
        visiting.delete(rule.id);
        done.add(rule.id);
        ordered.push(rule);
        stack.pop();
        continue;
      }
      const id = current.parents[current.next++];
      const parent = byId.get(id);
      if (!parent) throw new Error(`Missing dependency: ${id}`);
      if (phaseOrder.get(parent.phase)! > phaseOrder.get(rule.phase)!) {
        throw new Error(`Dependency ${id} runs after ${rule.id}`);
      }
      if (visiting.has(id)) throw new Error(`Rule dependency cycle at ${id}`);
      if (!done.has(id)) enter(parent);
    }
  }
  return ordered;
}

/** Immutable rule packs reuse their schedule. Mutable extensions are inspected again each turn. */
export function scheduleRules(rules: readonly Rule[]): readonly PhasePlan[] {
  const existing = compiled.get(rules);
  if (existing) return existing;
  const buckets = new Map<Phase, Rule[]>();
  for (const rule of orderRules(rules)) {
    const bucket = buckets.get(rule.phase);
    if (bucket) bucket.push(rule);
    else buckets.set(rule.phase, [rule]);
  }
  const plan = Object.freeze([...buckets].map(([phase, bucket]) => Object.freeze({ phase, rules: Object.freeze(bucket) })));
  if (Object.isFrozen(rules) && rules.every(rule => Object.isFrozen(rule) && (!rule.after || Object.isFrozen(rule.after)))) {
    compiled.set(rules, plan);
  }
  return plan;
}

function populationProposalsOf<P extends Proposal>(proposals: readonly P[]): (P & { effect: PopulationEffect })[] {
  return proposals.filter((proposal): proposal is P & { effect: PopulationEffect } =>
    proposal.effect.kind === 'population-transfer'
    || proposal.effect.kind === 'population-transition'
    || proposal.effect.kind === 'population-state'
    || proposal.effect.kind === 'population-delta');
}

function touchedPopulationCells(effects: readonly PopulationEffect[]): Set<number> {
  const cells = new Set<number>();
  for (const effect of effects) {
    if (effect.kind === 'population-transfer') {
      cells.add(effect.from);
      cells.add(effect.to);
    } else {
      cells.add(effect.cell);
    }
  }
  return cells;
}

function compactPopulationIfNeeded(
  game: Game,
  populationEffects: readonly PopulationEffect[],
  populationPlan: ReturnType<typeof planPopulation>,
  populationTouchedCells: Set<number>,
  onMerge?: (removed: number, survivor: number) => void,
): void {
  let needsCompaction = false;
  for (const effect of populationEffects) {
    if (effect.kind === 'population-delta' && effect.cause === 'death') continue;
    if (effect.kind !== 'population-state') {
      needsCompaction = true;
      break;
    }
    const sourceCount = populationPlan.groups.get(effect.group)?.group.count ?? 0;
    if (effect.amount < sourceCount) {
      needsCompaction = true;
      break;
    }
  }

  if (needsCompaction) {
    mergePopulation(game.model, populationTouchedCells, onMerge);
  }
}

/** Resolve a whole phase against one immutable snapshot. Incoming goods cannot be spent in that phase. */
export function commitEffects<P extends Proposal>(
  game: Game,
  snapshot: DeepReadonly<Model>,
  proposals: P[],
  options?: {
    phase?: Phase;
    allocation?(proposal: P, actual: number, group?: number, groups?: number[], domesticMove?: number): void;
    merge?(removed: number, survivor: number): void;
  },
): void {
  const effects = proposals.map(proposal => proposal.effect);
  const resourcePlan = planResourceSettlement(snapshot, effects, options?.phase);
  const deltas = new Map<string, number>();
  const causality = createPhaseCausality(game, snapshot);

  const populationProposals = populationProposalsOf(proposals);
  const populationEffects = populationProposals.map(proposal => proposal.effect);
  if (options?.phase && phaseOrder.get(options.phase)! >= phaseOrder.get('migrationAccounts')!
    && populationEffects.some(effect => effect.kind === 'population-transfer')) {
    throw new Error('Domestic moves must settle before the migrationAccounts phase.');
  }
  const populationPlan = planPopulation(snapshot, populationEffects);
  const populationTouchedCells = touchedPopulationCells(populationEffects);

  for (const proposal of proposals) {
    const { rule, effect } = proposal;
    switch (effect.kind) {
      case 'event':
        causality.recordEvent(rule, effect);
        break;
      case 'population-transfer':
      case 'population-transition':
      case 'population-state':
      case 'population-delta':
        break;
      default: {
        const actual = settleResourceEffect(game, snapshot, resourcePlan, deltas, effect);
        options?.allocation?.(proposal, actual);
        causality.recordEffect(rule, effect, actual);
        if (effect.kind === 'delta') causality.linkEventDelta(effect);
        break;
      }
    }
  }

  applyAccumulatedDeltas(game, deltas);

  const populationActuals = settlePopulation(game.model, populationEffects, populationPlan);
  if (game.model.society === 'agrarian' && populationEffects.some(effect => effect.kind === 'population-delta' && effect.cause === 'death')) {
    settleEstates(game.model, snapshot, populationEffects, populationActuals);
  }
  populationProposals.forEach((proposal, index) => {
    const { actual, resultingGroup, resultingGroups } = populationActuals[index];
    if (proposal.effect.kind === 'population-state' && proposal.effect.grainDelivery && actual > 0) {
      const receipt = proposal.effect.grainDelivery;
      const scale = actual / proposal.effect.amount;
      recordGrainShipment(game, receipt.from, receipt.to, personMonths(receipt.amount * scale),
        crowns(receipt.paid * scale), crowns(receipt.freightPaid * scale));
    }
    const move = proposal.effect.kind === 'population-transfer' && actual > 0 && resultingGroup !== undefined
      ? recordDomesticMove(game.model, snapshot, proposal.effect, actual) : undefined;
    options?.allocation?.(proposal, actual, resultingGroup, resultingGroups, move);
    causality.recordPopulation(proposal.rule, proposal.effect, actual, resultingGroup, resultingGroups, move);
  });
  causality.commit();

  compactPopulationIfNeeded(game, populationEffects, populationPlan, populationTouchedCells, (removed, survivor) => {
    causality.mergeGroups(removed, survivor);
    options?.merge?.(removed, survivor);
  });
  if (game.model.society === 'agrarian') projectGrainAccounts(game.model, populationTouchedCells);
}

function cloneModel(model: Model): Model {
  return {
    ...model,
    foreignMarket: { ...model.foreignMarket },
    cells: model.cells.map(cell => ({ ...cell })),
    populationGroups: model.populationGroups.map(groups => groups.map(group => ({
      ...group,
      attitudes: { ...group.attitudes },
    }))),
    neighbors: model.neighbors.map(neighbors => [...neighbors]),
    regions: [...model.regions],
    policy: {
      ...model.policy,
      spending: { ...model.policy.spending },
      subsidies: { ...model.policy.subsidies },
      laws: { ...model.policy.laws },
    },
    localSubsidies: model.localSubsidies.map(subsidy => ({
      ...subsidy,
      scope: subsidy.scope.kind === 'cells'
        ? { ...subsidy.scope, ids: [...subsidy.scope.ids] }
        : { ...subsidy.scope },
    })),
    budget: { ...model.budget },
  };
}

/** Reset period totals on the new month's private copy before its first phase. */
export function beginMonth(model: Model) {
  ageGrainRoutes(model);
  model.tick += 1;
  model.departures = [];
  model.domesticMoves = [];
  delete model.domesticMovesKnown;
  delete model.patrolReportKnown;
  if (model.society === 'foundations') {
    model.budget = { revenue: crowns(0), spending: crowns(0), interest: crowns(0), borrowed: crowns(0), funding: 1 };
  }
  if (model.society === 'agrarian') resetGrainMonth(model);
  for (const cell of model.cells) {
    if (model.society === 'agrarian') cell.starvationDeaths = people(0);
    cell.patrolHours = patrolHours(0);
    cell.theftAttempts = incidents(0);
    cell.theftsPrevented = incidents(0);
    cell.taxablePayroll = crowns(0);
    cell.incomeTaxCollected = crowns(0);
    cell.businessTaxCollected = crowns(0);
    cell.foodTraded = personMonths(0);
    cell.evaporationMm = millimetres(0);
    cell.runoffMm = millimetres(0);
  }
}

function cloneGameForStep(game: Game): Game {
  return {
    ...game,
    foodShipments: [],
    model: cloneModel(game.model),
    causes: [...game.causes],
    articles: [...game.articles],
    history: [...game.history],
    provenance: { ...game.provenance },
    lastEvents: { ...game.lastEvents },
  };
}

function proposalsForPhase(
  game: Game,
  snapshot: DeepReadonly<Model>,
  cache: DeepReadonly<StepCache>,
  rules: readonly Rule[],
): Proposal[] {
  const proposals: Proposal[] = [];
  const lastEvents = Object.freeze({ ...game.lastEvents });

  for (const rule of rules) {
    const randomNamespace = rule.randomNamespace ?? rule.id;
    const random = (cell: number, channel = '') => {
      return randomAt(snapshot.seed, snapshot.tick, randomNamespace, cell, channel);
    };
    const effects = rule.run({ model: snapshot, cache, random, lastEvents });
    assertRuleEffects(rule, effects);
    for (const effect of effects) proposals.push({ rule: rule.id, effect });
  }

  return proposals;
}

function snapshotForTrustedPhase(model: Model, proposals: readonly Proposal[]): DeepReadonly<Model> {
  const populationChanges = proposals.some(({ effect }) => effect.kind.startsWith('population-'));
  const moveChanges = proposals.some(({ effect }) => effect.kind === 'population-transfer'
    || (effect.kind === 'transfer' && effect.resource === 'cash' && effect.domesticMove !== undefined));
  const cellChanges = (model.society === 'agrarian' && populationChanges) || proposals.some(({ effect }) => {
    switch (effect.kind) {
      case 'delta':
      case 'water-transfer':
      case 'trade':
      case 'population-transfer':
      case 'population-delta':
        return true;
      case 'transfer':
        return typeof effect.from === 'number' || typeof effect.to === 'number';
      default:
        return false;
    }
  });

  return {
    ...model,
    domesticMoves: moveChanges ? model.domesticMoves.map(move => ({ ...move })) : model.domesticMoves,
    ...(model.grainRoutes ? { grainRoutes: { ...model.grainRoutes } } : {}),
    budget: { ...model.budget },
    cells: cellChanges ? model.cells.map(cell => ({ ...cell })) : model.cells,
    populationGroups: populationChanges
      ? model.populationGroups.map(groups => groups.map(group => ({
          ...group,
          attitudes: { ...group.attitudes },
        })))
      : model.populationGroups,
  } as DeepReadonly<Model>;
}

function runPhase(
  game: Game,
  phase: Phase,
  activeRules: readonly Rule[],
  cache: DeepReadonly<StepCache>,
): void {

  const profiling = Boolean((globalThis as typeof globalThis & { __SIM_PROFILE__?: boolean }).__SIM_PROFILE__);
  const trusted = activeRules.every(rule => TRUSTED_RULES.has(rule));
  let snapshot: DeepReadonly<Model>;
  let proposals: Proposal[];
  let snapshotMs = 0;
  let rulesMs = 0;

  if (trusted) {
    const rulesStart = profiling ? performance.now() : 0;
    proposals = proposalsForPhase(game, game.model as DeepReadonly<Model>, cache, activeRules);
    if (profiling) rulesMs = performance.now() - rulesStart;
    const snapshotStart = profiling ? performance.now() : 0;
    snapshot = snapshotForTrustedPhase(game.model, proposals);
    if (profiling) snapshotMs = performance.now() - snapshotStart;
  } else {
    const snapshotStart = profiling ? performance.now() : 0;
    snapshot = deepFreeze(structuredClone(game.model));
    if (profiling) snapshotMs = performance.now() - snapshotStart;
    const rulesStart = profiling ? performance.now() : 0;
    proposals = proposalsForPhase(game, snapshot, cache, activeRules);
    if (profiling) rulesMs = performance.now() - rulesStart;
  }

  const commitStart = profiling ? performance.now() : 0;
  commitEffects(game, snapshot, proposals, { phase });
  const commitMs = profiling ? performance.now() - commitStart : 0;

  let assertMs = 0;
  if (!trusted) {
    const assertStart = profiling ? performance.now() : 0;
    assertModel(game.model);
    if (profiling) assertMs = performance.now() - assertStart;
  }

  if (profiling) {
    console.log('PERF_PHASE', JSON.stringify({
      phase,
      rules: activeRules.map(rule => rule.id),
      proposals: proposals.length,
      snapshotMs,
      rulesMs,
      commitMs,
      assertMs,
      totalMs: snapshotMs + rulesMs + commitMs + assertMs,
    }));
  }
}

/** A read-only view after settlement, valid until the caller advances the iterator. */
export interface SettledPhase { phase: Phase; model: DeepReadonly<Model> }

export function* settledPhases(
  game: Game, rules: readonly Rule[] = rulesFor(game.model), omitRule?: string,
): Generator<SettledPhase, Game> {
  if (game.ended) return game;

  const schedule = scheduleRules(rules);
  const next = cloneGameForStep(game);
  beginMonth(next.model);
  const cache = buildStepCache(next.model);

  for (const phase of schedule) {
    const active = omitRule ? phase.rules.filter(rule => rule.id !== omitRule) : phase.rules;
    if (active.length) runPhase(next, phase.phase, active, cache);
    yield { phase: phase.phase, model: next.model };
  }

  assertModel(next.model);
  next.history.push(recordMonth(next, cache));

  writeMonthlyNews(next);
  next.ended = next.model.tick >= next.model.mandate;
  return next;
}

export function step(game: Game, rules: readonly Rule[] = rulesFor(game.model)): Game {
  const month = settledPhases(game, rules);
  let state = month.next();
  while (!state.done) state = month.next();
  return state.value;
}
