import { randomAt } from '../sim/math';
import { grainRouteKey } from '../sim/grain-routes';
import { populationStateFieldSpec } from '../sim/population/fields';
import { rulesFor } from '../sim/rules';
import { buildStepCache } from '../sim/step-cache';
import { effectTouchesTile, outputKeyForEffect } from './rule-analysis';
import { traceStep, type PhaseTrace, type RuleTrace, type StepTrace } from '../sim/trace';
import {
  PHASES,
  type Account,
  type Effect,
  type Game,
  type Model,
  type Rule,
} from '../sim/types';

export interface InfluencePath {
  source: 'model' | 'cache' | 'lastEvents';
  path: string;
  label: string;
}

export interface RuleConsumer {
  key: string;
  ruleId: string;
  phase: string;
  month: 'this month' | 'next month' | 'later month';
  monthsAhead: number;
  self: boolean;
  strength: number;
  paths: InfluencePath[];
}

export interface RuleInfluence {
  outputKey: string;
  writtenPaths: InfluencePath[];
  consumers: RuleConsumer[];
}

export interface RuleProducer {
  key: string;
  ruleId: string;
  phase: string;
  month: 'this month' | 'earlier cycle candidate';
  strength: number;
  paths: InfluencePath[];
}

export interface RuleInputInfluence {
  inputKey: string;
  readPaths: InfluencePath[];
  producers: RuleProducer[];
}

interface ReadSet {
  model: Set<string>;
  cache: Set<string>;
  lastEvents: Set<string>;
}

const CACHE_DEPENDENCIES: Record<string, readonly string[]> = {
  population: ['count'],
  adultPopulation: ['count', 'lifeStage'],
  employedAdults: ['count', 'lifeStage', 'employed'],
  workerPopulation: ['count', 'lifeStage', 'employed', 'occupation'],
  occupationCounts: ['count', 'lifeStage', 'employed', 'occupation'],
  occupationShares: ['count', 'lifeStage', 'employed', 'occupation'],
  laborCapacity: ['count', 'lifeStage', 'employed', 'occupation', 'health'],
  employmentRate: ['count', 'lifeStage', 'employed'],
  childShare: ['count', 'lifeStage'],
  seniorShare: ['count', 'lifeStage'],
  averageEducation: ['count', 'education'],
  averageIncome: ['count', 'income'],
  averageWealth: ['count', 'wealth'],
  averageHealth: ['count', 'health'],
  averageWellbeing: ['count', 'wellbeing'],
  averageApproval: ['count', 'approval'],
};

function words(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[._]/g, ' ')
    .replace(/\b\w/g, letter => letter.toUpperCase());
}

function trackedObject<T extends object>(
  value: T,
  prefix: string,
  reads: Set<string>,
): T {
  return new Proxy(value, {
    get(target, property, receiver) {
      const result = Reflect.get(target, property, receiver) as unknown;
      if (typeof property === 'symbol') return result;
      // Array positions change when residents move or cohorts merge. Keep identity in the graph.
      const segment = /^populationGroups\.\d+$/.test(prefix) && /^\d+$/.test(String(property))
        && result && typeof result === 'object' && 'id' in result ? `g${result.id}` : String(property);
      const path = prefix ? `${prefix}.${segment}` : segment;

      if (result !== null && typeof result === 'object') {
        return trackedObject(result as object, path, reads);
      }

      if (typeof result === 'number' || typeof result === 'boolean' || typeof result === 'string') {
        reads.add(path);
      }
      return result;
    },
    set() {
      throw new Error('Rules must not mutate their read snapshot');
    },
    deleteProperty() {
      throw new Error('Rules must not mutate their read snapshot');
    },
  }) as T;
}

function readSet(game: Game, phase: PhaseTrace, rule: Rule,
  model = structuredClone(phase.before), cache = structuredClone(buildStepCache(game.model))): ReadSet {
  const modelReads = new Set<string>();
  const cacheReads = new Set<string>();
  const eventReads = new Set<string>();
  const trackedModel = trackedObject(model, '', modelReads);
  const trackedCache = trackedObject(cache, '', cacheReads);
  const trackedEvents = trackedObject({ ...game.lastEvents }, '', eventReads);
  const randomNamespace = rule.randomNamespace ?? rule.id;

  rule.run({
    model: trackedModel,
    cache: trackedCache,
    lastEvents: trackedEvents,
    random: (cell, channel = '') => (
      randomAt(model.seed, model.tick, randomNamespace, cell, channel)
    ),
  });

  return { model: modelReads, cache: cacheReads, lastEvents: eventReads };
}

function accountPath(account: Account, resource: string): string | undefined {
  if (account === 'treasury') return resource === 'cash' ? 'treasury' : undefined;
  if (account === 'external') return resource === 'cash' ? 'externalCash' : undefined;
  return `cells.${account}.${resource}`;
}

function effectOutputKeys(effect: Effect): string[] {
  switch (effect.kind) {
    case 'delta': return [`delta.${effect.field}`];
    case 'transfer': return [outputKeyForEffect(effect)];
    case 'water-transfer': return [outputKeyForEffect(effect)];
    case 'repayDebt': return ['repayDebt.amount'];
    case 'trade': return [
      `trade.${effect.resource}.amount`,
      `trade.${effect.resource}.price`,
    ];
    case 'budget': return [
      'budget.debtDelta',
      ...Object.keys(effect.value).map(field => `budget.${field}`),
    ];
    case 'event': return [`event.${effect.key}`];
    case 'population-transfer': return ['population.transfer'];
    case 'population-transition': return Object.keys(effect.transition).map(field => `population.transition.${field}`);
    case 'population-state': return [...Object.keys(effect.change).map(field => `population.state.${field}`),
      ...(effect.grainDelivery ? ['grain.delivered'] : [])];
    case 'population-delta': return [`population.${effect.cause}`];
  }
}

const groupLocations = new WeakMap<Model, Map<number, number>>();
function locationOfGroup(model: Model, group: number): number | undefined {
  let locations = groupLocations.get(model);
  if (!locations) {
    locations = new Map<number, number>();
    model.populationGroups.forEach((groups, cell) => { for (const resident of groups) locations!.set(resident.id, cell); });
    groupLocations.set(model, locations);
  }
  return locations.get(group);
}

function pathsWrittenByEffect(effect: Effect, outputKey: string, recipients: readonly number[] | undefined, after: Model, moveIndex?: number): { source: 'model' | 'lastEvents'; path: string }[] {
  switch (effect.kind) {
    case 'delta':
      return [{ source: 'model', path: `cells.${effect.cell}.${effect.field}` }];
    case 'water-transfer': {
      const fields = effect.from === 'precipitationMm' ? [effect.to] : [effect.from, effect.to];
      return fields.map(field => ({ source: 'model', path: `cells.${effect.cell}.${field}` }));
    }
    case 'transfer': {
      const paths = [
        accountPath(effect.from, effect.resource),
        accountPath(effect.to, effect.resource),
      ].filter((path): path is string => Boolean(path));
      if (effect.resource === 'cash' && effect.domesticMove !== undefined) paths.push(`domesticMoves.${effect.domesticMove}.cashPaid`);
      if (effect.resource === 'cash' && effect.service) paths.push(`cells.${effect.to}.patrolHours`);
      if (effect.resource === 'cash' && effect.tax) paths.push(`cells.${effect.from}.${effect.tax}TaxCollected`);
      return paths.map(path => ({ source: 'model' as const, path }));
    }
    case 'trade': {
      const paths = [
        `cells.${effect.from}.${effect.resource}`,
        `cells.${effect.to}.${effect.resource}`,
        `cells.${effect.from}.cash`,
        `cells.${effect.to}.cash`,
      ];
      if (effect.resource === 'food') {
        paths.push(`cells.${effect.from}.foodTraded`, `cells.${effect.to}.foodTraded`);
      }
      return paths.map(path => ({ source: 'model' as const, path }));
    }
    case 'repayDebt':
      return ['treasury', 'externalCash', 'debt'].map(path => ({ source: 'model' as const, path }));
    case 'budget':
      return [
        ...(effect.debtDelta !== 0 && (!outputKey || outputKey === 'budget.debtDelta') ? [{ source: 'model' as const, path: 'debt' }] : []),
        ...Object.keys(effect.value).filter(field => !outputKey || outputKey === `budget.${field}`).map(path => ({
          source: 'model' as const,
          path: `budget.${path}`,
        })),
      ];
    case 'event':
      return [{ source: 'lastEvents', path: effect.key }];
    case 'population-transfer': {
      const paths = [effect.from, effect.to].flatMap(cell => [
        { source: 'model' as const, path: `cells.${cell}.population` },
        { source: 'model' as const, path: `populationGroups.${cell}` },
      ]);
      if (moveIndex !== undefined) {
        for (const field of ['from', 'to', 'group', 'count', 'cashPerPerson', 'cashPaid']) {
          paths.push({ source: 'model', path: `domesticMoves.${moveIndex}.${field}` });
        }
      }
      return paths;
    }
    case 'population-transition':
    case 'population-state': {
      const fields = effect.kind === 'population-state' ? Object.keys(effect.change) : Object.keys(effect.transition);
      const paths = fields.filter(field => !outputKey || outputKey.endsWith(`.${field}`)).flatMap(field => {
        const part = populationStateFieldSpec(field)?.storage === 'attitudes' ? `attitudes.${field}` : field;
        return (recipients ?? [effect.group]).flatMap(group => {
          const cell = locationOfGroup(after, group);
          return cell === undefined ? [] : [{ source: 'model' as const, path: `populationGroups.${cell}.g${group}.${part}` }];
        });
      });
      if (effect.kind === 'population-state' && effect.grainDelivery && (!outputKey || outputKey === 'grain.delivered')) {
        const { from, to } = effect.grainDelivery;
        paths.push({ source: 'model', path: `grainRoutes.${grainRouteKey(from, to)}.carriedKg` },
          { source: 'model', path: `cells.${from}.foodTraded` }, { source: 'model', path: `cells.${to}.foodTraded` });
      }
      return paths;
    }
    case 'population-delta': {
      const paths = [`populationGroups.${effect.cell}`, `cells.${effect.cell}.population`];
      if (effect.cause === 'emigration') paths.push('diaspora', 'departures');
      return paths.map(path => ({ source: 'model', path }));
    }
  }
}

function pathLabel(path: string, model: Model): string {
  const pathFreight = /^grainRoutes\.(\d+):(\d+)\.(\w+)$/.exec(path);
  if (pathFreight) return `Track ${pathFreight[1]} ↔ ${pathFreight[2]} · ${words(pathFreight[3])}`;
  const move = /^domesticMoves\.(\d+)\.(\w+)$/.exec(path);
  if (move) {
    const receipt = model.domesticMoves[Number(move[1])];
    if (receipt) return `Group #${receipt.group} · mapxel ${receipt.from} → ${receipt.to} · ${words(move[2])}`;
  }
  const cellMatch = /^cells\.(\d+)\.([^.]+)$/.exec(path);
  if (cellMatch) {
    const cell = model.cells[Number(cellMatch[1])];
    return `${cell?.name ?? `Mapxel ${cellMatch[1]}`} · ${words(cellMatch[2])}`;
  }
  const cacheMatch = /^peopleByCell\.(\d+)\.(.+)$/.exec(path);
  if (cacheMatch) {
    const cell = model.cells[Number(cacheMatch[1])];
    return `${cell?.name ?? `Mapxel ${cacheMatch[1]}`} · people ${words(cacheMatch[2])}`;
  }
  if (path.startsWith('budget.')) return `Budget · ${words(path.slice(7))}`;
  if (path === 'externalCash') return 'External Cash';
  return words(path);
}

function writtenPaths(
  trace: RuleTrace,
  outputKey: string,
  phase: PhaseTrace,
  cell?: number,
): InfluencePath[] {
  const seen = new Set<string>();
  const result: InfluencePath[] = [];

  for (const [index, effect] of trace.effects.entries()) {
    if (cell !== undefined && !effectTouchesTile(effect, cell)) continue;
    if ('amount' in effect && trace.allocated[index] === 0) continue;
    if (outputKey && !effectOutputKeys(effect).includes(outputKey)) continue;
    for (const write of pathsWrittenByEffect(effect, outputKey, trace.recipients.get(index), phase.after, trace.domesticMoves.get(index))) {
      const key = `${write.source}:${write.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        ...write,
        label: write.source === 'lastEvents'
          ? `Last Event · ${words(write.path)}`
          : pathLabel(write.path, phase.after),
      });
    }
  }
  return result;
}

function cacheDependency(path: string): { cell: number; fields: readonly string[] } | undefined {
  const match = /^peopleByCell\.(\d+)\.([^.]+)(?:\.([^.]+))?$/.exec(path);
  if (!match) return undefined;
  const summary = match[2];
  const fields = CACHE_DEPENDENCIES[summary];
  return fields ? { cell: Number(match[1]), fields } : undefined;
}

function populationWrite(path: string): { cell: number; field?: string } | undefined {
  const match = /^populationGroups\.(\d+)(?:\.g\d+\.(?:attitudes\.)?([^.]+))?$/.exec(path);
  if (!match) return undefined;
  return { cell: Number(match[1]), field: match[2] };
}

function matchingPaths(
  writes: readonly InfluencePath[],
  reads: ReadSet,
  includeCacheDependencies: boolean,
): InfluencePath[] {
  const containers = new Set<string>();
  for (const path of reads.model) {
    if (path.startsWith('populationGroups.')) containers.add(path.split('.', 2).join('.'));
    if (path.startsWith('departures.')) containers.add('departures');
  }
  const derivedFields = new Set<string>();
  if (includeCacheDependencies) {
    for (const path of reads.cache) {
      const dep = cacheDependency(path);
      if (!dep) continue;
      derivedFields.add(String(dep.cell));
      for (const field of dep.fields) derivedFields.add(`${dep.cell}:${field}`);
    }
  }
  return writes.filter(write => {
    if (write.source === 'lastEvents') return reads.lastEvents.has(write.path);
    if (write.source !== 'model') return false;
    if (reads.model.has(write.path) || containers.has(write.path)) return true;
    if (includeCacheDependencies && write.path.startsWith('grainRoutes.') && write.path.endsWith('.carriedKg')) {
      return reads.model.has(write.path.replace(/\.carriedKg$/, '.recentFreightKg'));
    }
    const group = includeCacheDependencies && populationWrite(write.path);
    return Boolean(group && derivedFields.has(group.field ? `${group.cell}:${group.field}` : String(group.cell)));
  });
}

function collectConsumers(
  game: Game,
  phases: readonly PhaseTrace[],
  writes: readonly InfluencePath[],
  ruleId: string,
  month: RuleConsumer['month'],
  afterPhaseIndex = -1,
  monthsAhead = 0,
): RuleConsumer[] {
  const consumers: RuleConsumer[] = [];
  const includeCacheDependencies = month !== 'this month';
  const cache = structuredClone(buildStepCache(game.model));

  phases.forEach(phase => {
    const index = PHASES.indexOf(phase.phase);
    if (month === 'this month' && index <= afterPhaseIndex) return;
    const model = structuredClone(phase.before);

    for (const trace of phase.rules) {
      const rule = rulesFor(game.model).find(candidate => candidate.id === trace.id);
      if (!rule) continue;
      const matched = matchingPaths(
        writes,
        readSet(game, phase, rule, model, cache),
        includeCacheDependencies,
      );
      if (!matched.length) continue;

      consumers.push({
        key: `${month}:${rule.id}`,
        ruleId: rule.id,
        phase: rule.phase,
        month,
        monthsAhead,
        self: rule.id === ruleId,
        strength: matched.length / Math.max(1, writes.length),
        paths: matched.slice(0, 6),
      });
    }
  });

  return consumers;
}

function inputGroupMatchesPath(inputKey: string, path: string): boolean {
  if (inputKey.startsWith('domesticMove.')) return /^domesticMoves\.\d+\.\w+$/.test(path) && path.endsWith(inputKey.slice('domesticMove'.length));
  if (inputKey.startsWith('cell.')) {
    const field = inputKey.slice('cell.'.length);
    return new RegExp(`^cells\\.\\d+\\.${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`).test(path);
  }
  if (inputKey.startsWith('people.')) {
    const field = inputKey.slice('people.'.length)
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\\\./g, '\\.');
    return new RegExp(`^peopleByCell\\.\\d+\\.${field}$`).test(path);
  }
  if (inputKey.startsWith('population.')) {
    const field = inputKey.slice('population.'.length).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^populationGroups\\.\\d+\\.g\\d+\\.(?:${field}|attitudes\\.${field})$`).test(path);
  }
  if (inputKey.startsWith('policy.')) return path === inputKey;
  if (inputKey.startsWith('budget.')) return path === inputKey;
  if (inputKey.startsWith('global.')) return path === inputKey.slice('global.'.length);
  if (inputKey.startsWith('lastEvent.')) return path === inputKey.slice('lastEvent.'.length);
  if (inputKey === 'localSubsidy.amount') return /^localSubsidies\.\d+\.amount$/.test(path);
  return false;
}

function inputReadPaths(
  game: Game,
  phase: PhaseTrace,
  ruleId: string,
  inputKey: string,
): InfluencePath[] {
  const rule = rulesFor(game.model).find(candidate => candidate.id === ruleId);
  if (!rule) return [];
  const reads = readSet(game, phase, rule);
  const paths: InfluencePath[] = [];

  for (const path of reads.model) {
    if (!inputGroupMatchesPath(inputKey, path)) continue;
    paths.push({ source: 'model', path, label: pathLabel(path, phase.before) });
  }
  for (const path of reads.cache) {
    if (!inputGroupMatchesPath(inputKey, path)) continue;
    paths.push({ source: 'cache', path, label: pathLabel(path, phase.before) });
  }
  for (const path of reads.lastEvents) {
    if (!inputGroupMatchesPath(inputKey, path)) continue;
    paths.push({ source: 'lastEvents', path, label: `Last Event · ${words(path)}` });
  }
  return paths;
}

function matchingReads(writes: readonly InfluencePath[], reads: readonly InfluencePath[]): InfluencePath[] {
  const keys = new Set(writes.map(write => `${write.source}:${write.path}`));
  const populationFields = new Set<string>();
  for (const write of writes) {
    const group = populationWrite(write.path);
    if (group) populationFields.add(`${group.cell}:${group.field ?? '*'}`);
  }
  return reads.filter(read => {
    if (keys.has(`${read.source}:${read.path}`)) return true;
    if (read.source === 'cache') {
      const dep = cacheDependency(read.path);
      return Boolean(dep && (populationFields.has(`${dep.cell}:*`) || dep.fields.some(field => populationFields.has(`${dep.cell}:${field}`))));
    }
    const group = populationWrite(read.path);
    return Boolean(group && populationFields.has(`${group.cell}:*`))
      || (read.path.startsWith('departures.') && keys.has('model:departures'));
  });
}

function collectProducers(
  phases: readonly PhaseTrace[],
  reads: readonly InfluencePath[],
  rulePhaseIndex: number,
): RuleProducer[] {
  const producers: RuleProducer[] = [];

  for (const phase of phases) {
    const phaseIndex = PHASES.indexOf(phase.phase);

    for (const trace of phase.rules) {
      const writes = writtenPaths(trace, '', phase);
      const matched = matchingReads(writes, reads).filter(read => phaseIndex < rulePhaseIndex || !read.path.startsWith('domesticMoves.'));
      if (!matched.length) continue;
      const cacheDerived = matched.some(read => read.source === 'cache');
      const month: RuleProducer['month'] = cacheDerived || phaseIndex >= rulePhaseIndex
        ? 'earlier cycle candidate'
        : 'this month';

      producers.push({
        key: `${month}:${trace.id}`,
        ruleId: trace.id,
        phase: phase.phase,
        month,
        strength: matched.length / Math.max(1, reads.length),
        paths: matched.slice(0, 6),
      });
    }
  }

  return producers.sort((left, right) => (
    Number(left.month === 'earlier cycle candidate') - Number(right.month === 'earlier cycle candidate')
      || right.strength - left.strength
      || left.ruleId.localeCompare(right.ruleId)
  ));
}

export function analyzeRuleInfluence(
  game: Game,
  phase: PhaseTrace,
  ruleId: string,
  outputKey: string,
  recorded?: StepTrace,
  horizon = 1,
  cell?: number,
): RuleInfluence {
  const ruleTrace = phase.rules.find(candidate => candidate.id === ruleId);
  if (!ruleTrace) return { outputKey, writtenPaths: [], consumers: [] };

  const writes = writtenPaths(ruleTrace, outputKey, phase, cell);
  if (!writes.length) return { outputKey, writtenPaths: [], consumers: [] };

  const baseline = recorded ?? traceStep(game);
  const phaseIndex = PHASES.indexOf(phase.phase);
  const consumers = collectConsumers(
    game,
    baseline.phases,
    writes,
    ruleId,
    'this month',
    phaseIndex,
  );

  let future = baseline.result;
  const persistentWrites = writes.filter(write => !write.path.startsWith('domesticMoves.') && write.path !== 'departures');
  const seenFutureRules = new Set<string>();
  for (let ahead = 1; ahead <= horizon && !future.ended && persistentWrites.length; ahead += 1) {
    const next = traceStep(future);
    const found = collectConsumers(future, next.phases, persistentWrites, ruleId,
      ahead === 1 ? 'next month' : 'later month', -1, ahead);
    for (const consumer of found) {
      if (seenFutureRules.has(consumer.ruleId)) continue;
      consumers.push(consumer);
      seenFutureRules.add(consumer.ruleId);
    }
    future = next.result;
  }

  return {
    outputKey,
    writtenPaths: writes,
    consumers,
  };
}

export function analyzeRuleInputInfluence(
  game: Game,
  phase: PhaseTrace,
  ruleId: string,
  inputKey: string,
  recorded?: StepTrace,
  responsivePaths?: ReadonlySet<string>,
): RuleInputInfluence {
  const reads = inputReadPaths(game, phase, ruleId, inputKey)
    .filter(read => !responsivePaths || responsivePaths.has(`${read.source}:${read.path}`));
  if (!reads.length) return { inputKey, readPaths: [], producers: [] };

  const baseline = recorded ?? traceStep(game);
  const phaseIndex = PHASES.indexOf(phase.phase);
  return {
    inputKey,
    readPaths: reads,
    producers: collectProducers(baseline.phases, reads, phaseIndex),
  };
}
