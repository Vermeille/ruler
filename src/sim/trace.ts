import { assertModel, beginMonth, commitEffects, scheduleRules } from './engine';
import { deepFreeze, randomAt, summarize } from './math';
import { writeMonthlyNews } from './narrative';
import { recordMonth } from './history';
import { assertRuleEffects } from './rule-direction';
import { rulesFor } from './rules';
import { buildStepCache } from './step-cache';
import {
  type DeepReadonly,
  type Effect,
  type Game,
  type Model,
  type Phase,
  type Rule,
  type RuleDirection,
  type StepCache,
  type Summary,
} from './types';

export interface RuleTrace {
  id: string;
  direction: RuleDirection;
  description: string;
  effects: Effect[];
  /** Amount allocated to each proposal. A bounded state delta is clamped with its peers at phase end. */
  allocated: Float64Array;
  /** Cohort splits and merges whose recipients differ from the requested identity. */
  recipients: Map<number, number[]>;
  /** Proposal index to its own settled domestic-move entry for the current month. */
  domesticMoves: Map<number, number>;
}

export interface PhaseTrace {
  phase: Phase;
  before: Model;
  after: Model;
  beforeSummary: Summary;
  afterSummary: Summary;
  rules: RuleTrace[];
  causesAdded: number;
  articlesAdded: number;
}

export interface StepTrace {
  result: Game;
  phases: PhaseTrace[];
}

function cloneModel(model: Model, previous?: Model, changedGroups?: Set<number>): Model {
  return {
    ...model,
    foreignMarket: { ...model.foreignMarket },
    departures: model.departures.map(departure => ({ ...departure })),
    domesticMoves: model.domesticMoves.map(move => ({ ...move })),
    ...(model.grainRoutes ? { grainRoutes: { ...model.grainRoutes } } : {}),
    cells: model.cells.map(cell => ({ ...cell })),
    populationGroups: model.populationGroups.map((groups, id) => previous && !changedGroups?.has(id)
      ? previous.populationGroups[id] : groups.map(group => ({
      ...group,
      attitudes: { ...group.attitudes },
    }))),
    neighbors: previous?.neighbors ?? model.neighbors.map(neighbors => [...neighbors]),
    regions: previous?.regions ?? [...model.regions],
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

function cloneGameForTrace(game: Game): Game {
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

function traceRule(
  snapshot: DeepReadonly<Model>,
  cache: DeepReadonly<StepCache>,
  lastEvents: Readonly<Record<string, number>>,
  rule: Rule,
): RuleTrace {
  const randomNamespace = rule.randomNamespace ?? rule.id;
  const random = (cell: number, channel = '') => {
    return randomAt(snapshot.seed, snapshot.tick, randomNamespace, cell, channel);
  };
  const effects = rule.run({ model: snapshot, cache, random, lastEvents });
  assertRuleEffects(rule, effects);

  return {
    id: rule.id,
    direction: rule.direction,
    description: rule.description,
    effects,
    allocated: new Float64Array(effects.length),
    recipients: new Map(),
    domesticMoves: new Map(),
  };
}

/**
 * Execute one month exactly like step(), while retaining the immutable input
 * snapshot, rule proposals, and settled output for every phase.
 *
 * This function is intentionally kept outside the player loop. Its unit test
 * asserts that the final Game is byte-for-byte equivalent to step(), so the
 * developer workbench cannot quietly become a second simulation engine.
 */
export function* traceMonth(
  game: Game,
  rules: readonly Rule[] = rulesFor(game.model),
): Generator<PhaseTrace, Game> {
  if (game.ended) return game;

  const schedule = scheduleRules(rules);
  const next = cloneGameForTrace(game);
  beginMonth(next.model);
  const cache = buildStepCache(next.model);
  let before = cloneModel(next.model);

  for (const { phase, rules: activeRules } of schedule) {
    const snapshot = deepFreeze(before);
    const causesBefore = next.causes.length;
    const articlesBefore = next.articles.length;
    const lastEvents = Object.freeze({ ...next.lastEvents });
    const ruleTraces = activeRules.map(rule => traceRule(snapshot, cache, lastEvents, rule));

    const proposals = ruleTraces.flatMap(owner => owner.effects.map((effect, index) => ({ rule: owner.id, effect, index, owner })));
    const merged = new Map<number, number>();
    commitEffects(next, snapshot, proposals, {
      phase,
      allocation({ owner, effect, index }, actual, group, groups, domesticMove) {
        owner.allocated[index] = actual;
        if (domesticMove !== undefined) owner.domesticMoves.set(index, domesticMove);
        if (groups) owner.recipients.set(index, groups);
        else if (group !== undefined && (!('group' in effect) || group !== effect.group)) owner.recipients.set(index, [group]);
      },
      merge(removed, survivor) { merged.set(removed, survivor); },
    });
    if (merged.size) {
      for (const { owner, effect, index } of proposals) {
        if (effect.kind !== 'population-state' && effect.kind !== 'population-transition') continue;
        const recipients = owner.recipients.get(index);
        if (recipients) owner.recipients.set(index, [...new Set(recipients.map(id => merged.get(id) ?? id))]);
        else if (merged.has(effect.group)) owner.recipients.set(index, [merged.get(effect.group)!]);
      }
    }
    assertModel(next.model);

    const changedGroups = new Set<number>();
    for (const { effect } of proposals) {
      if (effect.kind === 'population-transfer') { changedGroups.add(effect.from); changedGroups.add(effect.to); }
      if (effect.kind === 'population-state' || effect.kind === 'population-transition' || effect.kind === 'population-delta') changedGroups.add(effect.cell);
    }
    const after = cloneModel(next.model, before, changedGroups);
    deepFreeze(after);
    yield {
      phase,
      before,
      after,
      beforeSummary: summarize(before),
      afterSummary: summarize(after),
      rules: ruleTraces,
      causesAdded: next.causes.length - causesBefore,
      articlesAdded: next.articles.length - articlesBefore,
    };
    before = after;
  }

  next.history.push(recordMonth(next, cache));
  writeMonthlyNews(next);
  next.ended = next.model.tick >= next.model.mandate;

  return next;
}

export function traceStep(game: Game, rules: readonly Rule[] = rulesFor(game.model)): StepTrace {
  const phases: PhaseTrace[] = [], month = traceMonth(game, rules);
  let frame = month.next();
  while (!frame.done) {
    phases.push(frame.value);
    frame = month.next();
  }
  return { result: frame.value, phases };
}
