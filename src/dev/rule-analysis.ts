import { randomAt } from '../sim/math';
import { settledPhases, type SettledPhase } from '../sim/engine';
import { POPULATION_STATE_FIELD_NAMES, readPopulationStateField } from '../sim/population/fields';
import { domesticMovementAt } from '../sim/population/selectors';
import { rulesFor } from '../sim/rules';
import { buildStepCache } from '../sim/step-cache';
import { foodMassKg } from '../sim/units';
import { waterFieldNames } from '../ui/sim-units';
import type { PhaseTrace, StepTrace } from '../sim/trace';
import {
  MUTABLE_FIELDS,
  type DeepReadonly,
  type Effect,
  type Game,
  type Model,
  type Observation,
  type Rule,
} from '../sim/types';

export interface InputGroup {
  key: string;
  label: string;
  category: InputCategory;
  reads: number;
  analyzed: number;
  importance: number;
  example: string;
}

export interface OutputGroup {
  key: string;
  label: string;
  effects: number;
  magnitude: number;
  minimum: number;
  maximum: number;
}

export interface JacobianCell {
  key: string;
  inputKey: string;
  outputKey: string;
  strength: number;
  response: number;
  derivative: number;
  sign: 'positive' | 'negative' | 'mixed' | 'none';
  example: string;
  nudge: string;
}

export interface FootprintCell {
  id: number;
  score: number;
  outputKeys: string[];
  outputScores: Record<string, number>;
}

export interface FootprintFlow {
  key: string;
  from: number;
  to: number;
  outputKey: string;
  label: string;
  field: Observation['field'];
  amount: number;
  score: number;
}

export interface StateImpact {
  label: string;
  relative: number;
  absolute: number;
  paired?: { field: Observation['field']; enabled: number; disabled: number };
}

export interface DownstreamStage {
  key: string;
  month: 'this month' | 'next month';
  phase: string;
  changedCells: number;
  impacts: StateImpact[];
  magnitude: number;
}

export interface RuleAnalysis {
  ruleId: string;
  description: string;
  phase: string;
  inputs: InputGroup[];
  structuralInputs: InputGroup[];
  outputs: OutputGroup[];
  jacobian: JacobianCell[];
  footprintCells: FootprintCell[];
  footprintFlows: FootprintFlow[];
  downstream: DownstreamStage[];
  analyzedReads: number;
  totalReads: number;
  responsivePaths: Record<string, string[]>;
}

type Scalar = string | number | boolean;
type InputCategory = 'cell' | 'people' | 'policy' | 'budget' | 'global' | 'random' | 'event' | 'structure';
type InputSource = 'model' | 'cache' | 'lastEvents' | 'random';

interface ConcreteInput {
  key: string;
  source: InputSource;
  path: string;
  groupKey: string;
  groupLabel: string;
  category: InputCategory;
  value: Scalar;
  cell?: number;
  otherCell?: number;
  perturbable: boolean;
  example: string;
}

interface Perturbation {
  value: number | boolean;
  delta: number;
  label: string;
}

interface VectorChannel {
  key: string;
  groupKey: string;
  groupLabel: string;
  value: number;
  perRecipient?: number;
}

interface OutputDifference {
  absolute: number;
  signed: number;
}

interface ConcreteResponse {
  input: ConcreteInput;
  perturbation: Perturbation;
  byOutput: Map<string, OutputDifference>;
}

const CELL_STRUCTURAL_FIELDS = new Set(['id', 'x', 'y', 'region', 'name', 'biome']);
const NORMALIZED_FIELDS = new Set<string>([
  'elevation',
  'fertility',
  'minerals',
  'children',
  'seniors',
  'education',
  'health',
  'happiness',
  'approval',
  'crime',
  'pollution',
  'infrastructure',
  'employment',
  'employmentRate',
  'childShare',
  'seniorShare',
  'averageEducation',
  'averageHealth',
  'averageWellbeing',
  'averageApproval',
  'foodSecurity',
  'sportsInterest',
  'agriculture',
  'manufacturing',
  'services',
  'sports',
  'businessHealth',
  'funding',
  'incomeTax',
  'businessTax',
]);
const MAX_INPUTS_PER_GROUP = 5;
const MAX_ANALYZED_INPUTS = 72;

function words(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[._]/g, ' ')
    .replace(/\b\w/g, letter => letter.toUpperCase());
}

function classifyModelRead(
  path: string,
  value: Scalar,
  model: DeepReadonly<Model>,
): Omit<ConcreteInput, 'key' | 'source' | 'path' | 'value'> {
  const cellMatch = /^cells\.(\d+)\.([^.]+)$/.exec(path);
  if (cellMatch) {
    const cell = Number(cellMatch[1]);
    const field = cellMatch[2];
    const structural = CELL_STRUCTURAL_FIELDS.has(field);
    return {
      groupKey: `cell.${field}`,
      groupLabel: structural ? `Cell ${words(field)} (structure)` : `Cell ${words(field)}`,
      category: structural ? 'structure' : 'cell',
      cell,
      perturbable: !structural && (typeof value === 'number' || typeof value === 'boolean'),
      example: `${model.cells[cell]?.name ?? `cell ${cell}`} · ${field}`,
    };
  }

  const groupMatch = /^populationGroups\.(\d+)\.\d+\.([^.]+)(?:\.([^.]+))?$/.exec(path);
  if (groupMatch) {
    const cell = Number(groupMatch[1]);
    const field = groupMatch[3] ?? groupMatch[2];
    const structural = ['id', 'archetype', 'lifeStage', 'occupation'].includes(field);
    return {
      groupKey: `population.${field}`,
      groupLabel: structural ? `Group ${words(field)} (structure)` : `Group ${words(field)}`,
      category: structural ? 'structure' : 'people',
      cell,
      perturbable: !structural && (typeof value === 'number' || typeof value === 'boolean'),
      example: `${model.cells[cell]?.name ?? `cell ${cell}`} · group ${field}`,
    };
  }

  const movement = /^domesticMoves\.(\d+)\.(\w+)$/.exec(path);
  if (movement) {
    const receipt = model.domesticMoves[Number(movement[1])];
    const field = movement[2];
    const structural = field === 'from' || field === 'to' || field === 'group';
    return {
      groupKey: `domesticMove.${field}`, groupLabel: `Settled move · ${words(field)}`,
      category: structural ? 'structure' : 'people', perturbable: !structural && typeof value === 'number',
      cell: receipt.from, otherCell: receipt.to, example: `Group #${receipt.group} · mapxel ${receipt.from} → ${receipt.to}`,
    };
  }
  if (path.startsWith('policy.')) {
    const key = path.slice('policy.'.length);
    return {
      groupKey: `policy.${key}`,
      groupLabel: `Policy · ${words(key)}`,
      category: 'policy',
      perturbable: typeof value === 'number' || typeof value === 'boolean',
      example: `policy.${key}`,
    };
  }

  if (path.startsWith('budget.')) {
    const key = path.slice('budget.'.length);
    return {
      groupKey: `budget.${key}`,
      groupLabel: `Budget · ${words(key)}`,
      category: 'budget',
      perturbable: typeof value === 'number',
      example: `budget.${key}`,
    };
  }

  const subsidyAmount = /^localSubsidies\.(\d+)\.amount$/.exec(path);
  if (subsidyAmount) {
    return {
      groupKey: 'localSubsidy.amount',
      groupLabel: 'Local Subsidy · Amount',
      category: 'policy',
      perturbable: typeof value === 'number',
      example: `local subsidy ${Number(subsidyAmount[1]) + 1} amount`,
    };
  }

  if (path === 'treasury' || path === 'debt' || path === 'externalCash') {
    return {
      groupKey: `global.${path}`,
      groupLabel: words(path),
      category: 'global',
      perturbable: typeof value === 'number',
      example: path,
    };
  }

  const structural = path === 'seed'
    || path === 'archetypeModelVersion'
    || path === 'nextPopulationGroupId'
    || path === 'foreignMarket.port'
    || /^departures\.\d+\.(?:cell|group|archetype)$/.test(path)
    || path === 'width'
    || path === 'height'
    || path === 'tick'
    || path === 'mandate'
    || path.startsWith('neighbors.')
    || path.startsWith('regions.')
    || path.endsWith('.length')
    || path.includes('.scope.')
    || path.endsWith('.sector');

  return {
    groupKey: structural ? `structure.${path.split('.')[0]}` : `global.${path}`,
    groupLabel: structural ? `${words(path.split('.')[0])} (structure)` : words(path),
    category: structural ? 'structure' : 'global',
    perturbable: !structural && (typeof value === 'number' || typeof value === 'boolean'),
    example: path,
  };
}

function classifyCacheRead(
  path: string,
  value: Scalar,
  model: DeepReadonly<Model>,
): Omit<ConcreteInput, 'key' | 'source' | 'path' | 'value'> {
  const match = /^peopleByCell\.(\d+)\.([^.]+)(?:\.([^.]+))?$/.exec(path);
  const cell = match ? Number(match[1]) : undefined;
  const field = match
    ? (match[3] ? `${match[2]}.${match[3]}` : match[2])
    : path;
  const structural = path.endsWith('.length');
  return {
    groupKey: structural ? `structure.${path.split('.')[0]}` : `people.${field}`,
    groupLabel: structural ? `${words(path.split('.')[0])} (structure)` : `People · ${words(field)}`,
    category: structural ? 'structure' : 'people',
    cell,
    perturbable: !structural && (typeof value === 'number' || typeof value === 'boolean'),
    example: cell === undefined
      ? `step cache · ${field}`
      : `${model.cells[cell]?.name ?? `cell ${cell}`} · people ${field}`,
  };
}

function recordPrimitive(
  reads: Map<string, ConcreteInput>,
  source: InputSource,
  path: string,
  value: Scalar,
  model: DeepReadonly<Model>,
): void {
  const key = `${source}:${path}`;
  if (reads.has(key)) return;

  if (source === 'lastEvents') {
    reads.set(key, {
      key,
      source,
      path,
      value,
      groupKey: `lastEvent.${path}`,
      groupLabel: `Last Event · ${words(path)}`,
      category: 'event',
      perturbable: typeof value === 'number',
      example: `lastEvents.${path}`,
    });
    return;
  }

  const classified = source === 'cache'
    ? classifyCacheRead(path, value, model)
    : classifyModelRead(path, value, model);
  reads.set(key, { key, source, path, value, ...classified });
}

function trackedObject<T extends object>(
  value: T,
  prefix: string,
  source: Exclude<InputSource, 'random'>,
  reads: Map<string, ConcreteInput>,
  model: DeepReadonly<Model>,
): T {
  return new Proxy(value, {
    get(target, property, receiver) {
      const result = Reflect.get(target, property, receiver) as unknown;
      if (typeof property === 'symbol') return result;
      const path = prefix ? `${prefix}.${String(property)}` : String(property);

      if (result !== null && typeof result === 'object') {
        return trackedObject(result as object, path, source, reads, model);
      }

      if (typeof result === 'number' || typeof result === 'boolean' || typeof result === 'string') {
        recordPrimitive(reads, source, path, result, model);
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

function runTrackedRule(
  game: Game,
  phase: PhaseTrace,
  rule: Rule,
): { effects: Effect[]; reads: ConcreteInput[] } {
  const reads = new Map<string, ConcreteInput>();
  // The diagnostic proxies themselves enforce read-only access. The cache is
  // derived from the step-start game, matching production rather than being
  // recomputed from each phase snapshot.
  const model = structuredClone(phase.before);
  const cache = structuredClone(buildStepCache(game.model));
  const trackedModel = trackedObject(model, '', 'model', reads, model);
  const trackedCache = trackedObject(cache, '', 'cache', reads, model);
  const trackedEvents = trackedObject(
    { ...game.lastEvents },
    '',
    'lastEvents',
    reads,
    model,
  );
  const randomNamespace = rule.randomNamespace ?? rule.id;

  const random = (cell: number, channel = '') => {
    const path = `${cell}:${channel || 'default'}`;
    const value = randomAt(model.seed, model.tick, randomNamespace, cell, channel);
    const key = `random:${path}`;
    if (!reads.has(key)) {
      // Group the same kind of draw across residents and destinations. The raw path still
      // addresses the individual draw during a numerical probe.
      const family = (channel || 'default').replace(/:\d+(?=:|$)/g, ':#');
      reads.set(key, {
        key,
        source: 'random',
        path,
        value,
        groupKey: `random.${family}`,
        groupLabel: `Random · ${words(family)}`,
        category: 'random',
        cell,
        perturbable: true,
        example: `${model.cells[cell]?.name ?? `cell ${cell}`} · random(${channel || 'default'})`,
      });
    }
    return value;
  };

  return {
    effects: rule.run({
      model: trackedModel,
      cache: trackedCache,
      random,
      lastEvents: trackedEvents,
    }),
    reads: [...reads.values()],
  };
}

function outputChannels(effects: readonly Effect[]): VectorChannel[] {
  const channels: VectorChannel[] = [];

  for (const effect of effects) {
    switch (effect.kind) {
      case 'delta':
        channels.push({
          key: `delta:${effect.cell}:${effect.field}`,
          groupKey: `delta.${effect.field}`,
          groupLabel: `Δ ${words(effect.field)}`,
          value: effect.amount,
        });
        break;
      case 'transfer':
        channels.push({
          key: `${outputKeyForEffect(effect)}:${effect.from}:${effect.to}`,
          groupKey: outputKeyForEffect(effect),
          groupLabel: effect.resource === 'cash' && effect.tax ? `${words(effect.tax)} tax collected`
            : effect.resource === 'cash' && effect.service ? 'Patrol pay' : `${words(effect.resource)} Flow`,
          value: effect.amount,
        });
        break;
      case 'water-transfer':
        channels.push({
          key: `water:${effect.cell}:${effect.from}:${effect.to}`,
          groupKey: outputKeyForEffect(effect),
          groupLabel: `${waterFieldNames[effect.from]} → ${waterFieldNames[effect.to]}`,
          value: effect.amount,
        });
        break;
      case 'repayDebt':
        channels.push({ key: 'repayDebt', groupKey: 'repayDebt.amount', groupLabel: 'Debt Repayment', value: effect.amount });
        break;
      case 'trade':
        channels.push({
          key: `trade:${effect.from}:${effect.to}:${effect.resource}:amount`,
          groupKey: `trade.${effect.resource}.amount`,
          groupLabel: `${words(effect.resource)} Trade`,
          value: effect.amount,
        });
        channels.push({
          key: `trade:${effect.from}:${effect.to}:${effect.resource}:price`,
          groupKey: `trade.${effect.resource}.price`,
          groupLabel: `${words(effect.resource)} Trade Price`,
          value: effect.price,
        });
        break;
      case 'budget':
        channels.push({
          key: 'budget:debtDelta',
          groupKey: 'budget.debtDelta',
          groupLabel: 'Debt Change',
          value: effect.debtDelta,
        });
        for (const [field, value] of Object.entries(effect.value)) {
          channels.push({
            key: `budget:${field}`,
            groupKey: `budget.${field}`,
            groupLabel: `Budget · ${words(field)}`,
            value,
          });
        }
        break;
      case 'event':
        channels.push({
          key: `event:${effect.key}`,
          groupKey: `event.${effect.key}`,
          groupLabel: `Event · ${words(effect.key)}`,
          value: 1,
        });
        break;
      case 'population-transfer':
        channels.push({
          key: `population-transfer:${effect.group}:${effect.from}:${effect.to}`,
          groupKey: 'population.transfer', groupLabel: 'Population Group Flow', value: effect.amount,
        });
        break;
      case 'population-transition':
        for (const [field, value] of Object.entries(effect.transition)) {
          channels.push({
            key: `population-transition:${effect.group}:${field}:${String(value)}`,
            groupKey: `population.transition.${field}`,
            groupLabel: `Group ${words(field)} Transition`, value: effect.amount,
          });
        }
        break;
      case 'population-state':
        if (effect.grainDelivery) {
          const load = effect.grainDelivery;
          channels.push({ key: `grain:${load.from}:${load.to}:${effect.group}`, groupKey: 'grain.delivered',
            groupLabel: 'Grain delivered (kg)', value: foodMassKg(load.amount) });
        }
        for (const [field, change] of Object.entries(effect.change)) {
          channels.push({
            key: `population-state:${effect.group}:${field}`,
            groupKey: `population.state.${field}`,
            groupLabel: `Group ${words(field)} Change`, value: change * effect.amount, perRecipient: change,
          });
        }
        break;
      case 'population-delta':
        channels.push({
          key: `population-delta:${effect.cell}:${effect.group ?? effect.archetype}:${effect.cause}`,
          groupKey: `population.${effect.cause}`,
          groupLabel: `Population ${words(effect.cause)}`,
          value: effect.amount,
        });
        break;
    }
  }

  return channels;
}

function channelMap(effects: readonly Effect[]): Map<string, VectorChannel> {
  const result = new Map<string, VectorChannel>();
  for (const channel of outputChannels(effects)) {
    const current = result.get(channel.key);
    if (current) current.value += channel.value;
    else result.set(channel.key, { ...channel });
  }
  return result;
}

function outputDifferences(
  baseline: readonly Effect[],
  changed: readonly Effect[],
): Map<string, OutputDifference> {
  const before = channelMap(baseline);
  const after = channelMap(changed);
  const keys = new Set([...before.keys(), ...after.keys()]);
  const byGroup = new Map<string, OutputDifference>();

  for (const key of keys) {
    const baselineChannel = before.get(key);
    const changedChannel = after.get(key);
    const groupKey = baselineChannel?.groupKey ?? changedChannel!.groupKey;
    const difference = (changedChannel?.value ?? 0) - (baselineChannel?.value ?? 0);
    const current = byGroup.get(groupKey) ?? { absolute: 0, signed: 0 };
    current.absolute += Math.abs(difference);
    current.signed += difference;
    byGroup.set(groupKey, current);
  }

  return byGroup;
}

/** Copy just the branch being perturbed. Sibling branches retain their immutable phase values. */
function withInput<T>(root: T, path: string, value: number | boolean): T {
  const parts = path.split('.');
  function replace(node: unknown, depth: number): unknown {
    if (depth === parts.length) return value;
    const source = node as Record<string, unknown>, key = parts[depth];
    const copy = (Array.isArray(node) ? [...node] : { ...source }) as Record<string, unknown>;
    copy[key] = replace(source[key], depth + 1);
    return Object.freeze(copy);
  }
  return replace(root, 0) as T;
}

function perturbationFor(input: ConcreteInput): Perturbation | undefined {
  if (typeof input.value === 'boolean') {
    return {
      value: !input.value,
      delta: input.value ? -1 : 1,
      label: `${input.value ? 'true' : 'false'} → ${input.value ? 'false' : 'true'}`,
    };
  }

  if (typeof input.value !== 'number' || !Number.isFinite(input.value)) return undefined;

  const leaf = input.path.split('.').at(-1) ?? input.path;
  const normalized = NORMALIZED_FIELDS.has(leaf) || input.source === 'random';
  const magnitude = normalized
    ? 0.01
    : Math.max(Math.abs(input.value) * 0.01, 0.01);
  const direction = normalized && input.value >= 0.995 ? -1 : 1;
  const delta = magnitude * direction;
  let value = input.value + delta;
  if (input.source === 'random') value = Math.max(0, Math.min(1, value));

  return {
    value,
    delta: value - input.value,
    label: `${input.value.toPrecision(4)} → ${value.toPrecision(4)}`,
  };
}

function runPerturbedRule(
  game: Game,
  phase: PhaseTrace,
  rule: Rule,
  input: ConcreteInput,
  perturbation: Perturbation,
  startingCache: ReturnType<typeof buildStepCache>,
): Effect[] {
  const frozen = input.source === 'model' ? withInput(phase.before, input.path, perturbation.value) : phase.before;
  const frozenCache = input.source === 'cache' ? withInput(startingCache, input.path, perturbation.value) : startingCache;
  const lastEvents = { ...game.lastEvents };
  const randomOverride = new Map<string, number>();
  if (input.source === 'lastEvents') {
    lastEvents[input.path] = perturbation.value as number;
  } else if (input.source === 'random') {
    randomOverride.set(input.path, perturbation.value as number);
  }

  const randomNamespace = rule.randomNamespace ?? rule.id;
  return rule.run({
    model: frozen,
    cache: frozenCache,
    lastEvents: Object.freeze(lastEvents),
    random: (cell, channel = '') => {
      const key = `${cell}:${channel || 'default'}`;
      return randomOverride.get(key)
        ?? randomAt(frozen.seed, frozen.tick, randomNamespace, cell, channel);
    },
  });
}

function effectCellActivity(
  effects: readonly Effect[],
  model: DeepReadonly<Model>,
  allocated?: Float64Array,
): Map<number, number> {
  const activity = new Map<number, number>();
  const add = (cell: number, value: number) => {
    activity.set(cell, (activity.get(cell) ?? 0) + value);
  };

  for (const [index, effect] of effects.entries()) {
    const amount = allocated?.[index] ?? ('amount' in effect ? effect.amount : 0);
    if ('amount' in effect && amount === 0) continue;
    switch (effect.kind) {
      case 'delta': {
        const baseline = Math.abs(model.cells[effect.cell]?.[effect.field] ?? 0);
        add(effect.cell, Math.abs(amount) / Math.max(baseline, 0.01));
        break;
      }
      case 'water-transfer':
        add(effect.cell, amount / Math.max(1, model.cells[effect.cell][effect.from]));
        break;
      case 'transfer': {
        if (typeof effect.from === 'number') {
          const stock = Math.abs(model.cells[effect.from]?.[effect.resource] ?? 0);
          add(effect.from, amount / Math.max(stock, 1));
        }
        if (typeof effect.to === 'number') {
          const stock = Math.abs(model.cells[effect.to]?.[effect.resource] ?? 0);
          add(effect.to, amount / Math.max(stock, 1));
        }
        break;
      }
      case 'trade': {
        const sellerStock = Math.abs(model.cells[effect.from]?.[effect.resource] ?? 0);
        const buyerStock = Math.abs(model.cells[effect.to]?.[effect.resource] ?? 0);
        add(effect.from, amount / Math.max(sellerStock, 1));
        add(effect.to, amount / Math.max(buyerStock, 1));
        break;
      }
      case 'event':
        for (const cell of effect.evidence.cells) add(cell, 1);
        break;
      case 'population-transfer':
        add(effect.from, amount / Math.max(1, model.cells[effect.from].population));
        add(effect.to, amount / Math.max(1, model.cells[effect.to].population));
        break;
      case 'population-transition':
      case 'population-state':
      case 'population-delta':
        add(effect.cell, amount / Math.max(1, model.cells[effect.cell].population));
        break;
      case 'budget':
      case 'repayDebt':
        break;
    }
  }

  return activity;
}

function chooseInputs(
  reads: readonly ConcreteInput[],
  effects: readonly Effect[],
  model: DeepReadonly<Model>,
  cell?: number,
): ConcreteInput[] {
  const activity = effectCellActivity(effects, model);
  const focusCells = new Set(
    [...activity.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([cell]) => cell),
  );
  const byGroup = new Map<string, ConcreteInput[]>();
  if (cell !== undefined) {
    focusCells.add(cell);
    for (const neighbor of model.neighbors[cell]) focusCells.add(neighbor);
  }

  for (const input of reads.filter(item => item.perturbable)) {
    const list = byGroup.get(input.groupKey) ?? [];
    list.push(input);
    byGroup.set(input.groupKey, list);
  }

  const selected: ConcreteInput[] = [];
  for (const list of byGroup.values()) {
    const focused = list.filter(input => input.cell === undefined || focusCells.has(input.cell)
      || (input.otherCell !== undefined && focusCells.has(input.otherCell)));
    const candidates = focused.length ? focused : list;
    if (cell !== undefined) candidates.sort((a, b) => Number(b.cell === cell || b.otherCell === cell) - Number(a.cell === cell || a.otherCell === cell));
    selected.push(...candidates.slice(0, MAX_INPUTS_PER_GROUP));
  }

  return selected.slice(0, MAX_ANALYZED_INPUTS);
}

function concreteResponses(
  game: Game,
  phase: PhaseTrace,
  rule: Rule,
  baselineEffects: readonly Effect[],
  inputs: readonly ConcreteInput[],
  cell?: number,
): ConcreteResponse[] {
  const startingCache = buildStepCache(game.model);
  return inputs.flatMap(input => {
    const perturbation = perturbationFor(input);
    if (!perturbation || Math.abs(perturbation.delta) < 1e-12) return [];
    const effects = runPerturbedRule(game, phase, rule, input, perturbation, startingCache);
    return [{
      input,
      perturbation,
      byOutput: outputDifferences(baselineEffects, effectsForTile(effects, cell)),
    }];
  });
}

function buildOutputs(effects: readonly Effect[]): OutputGroup[] {
  const groups = new Map<string, OutputGroup>();
  for (const channel of outputChannels(effects)) {
    const reading = channel.perRecipient ?? channel.value;
    const current = groups.get(channel.groupKey) ?? {
      key: channel.groupKey,
      label: channel.groupLabel,
      effects: 0,
      magnitude: 0,
      minimum: reading, maximum: reading,
    };
    current.effects += 1;
    current.magnitude += Math.abs(channel.value);
    current.minimum = Math.min(current.minimum, reading);
    current.maximum = Math.max(current.maximum, reading);
    groups.set(channel.groupKey, current);
  }

  return [...groups.values()];
}

function buildJacobian(
  reads: readonly ConcreteInput[],
  responses: readonly ConcreteResponse[],
  outputs: readonly OutputGroup[],
): { inputs: InputGroup[]; cells: JacobianCell[] } {
  const outputKeys = new Set(outputs.map(output => output.key));
  const responseByPair = new Map<string, {
    derivative: number;
    response: number;
    signed: number;
    example: string;
    nudge: string;
  }>();

  for (const item of responses) {
    for (const [outputKey, difference] of item.byOutput) {
      if (!outputKeys.has(outputKey)) continue;
      const derivative = difference.absolute / Math.max(Math.abs(item.perturbation.delta), 1e-12);
      const pairKey = `${item.input.groupKey}→${outputKey}`;
      const current = responseByPair.get(pairKey);
      if (difference.absolute <= 1e-12) continue;
      if (!current || difference.absolute > current.response) {
        responseByPair.set(pairKey, {
          derivative,
          response: difference.absolute,
          signed: difference.signed * Math.sign(item.perturbation.delta),
          example: item.input.example,
          nudge: item.perturbation.label,
        });
      }
    }
  }

  const maxByOutput = new Map<string, number>();
  for (const [pairKey, response] of responseByPair) {
    const outputKey = pairKey.split('→')[1];
    maxByOutput.set(outputKey, Math.max(maxByOutput.get(outputKey) ?? 0, response.response));
  }

  const cells: JacobianCell[] = [];
  for (const [pairKey, response] of responseByPair) {
    const [inputKey, outputKey] = pairKey.split('→');
    const strength = response.response / Math.max(maxByOutput.get(outputKey) ?? 0, 1e-12);
    const sign = response.response < 1e-12
      ? 'none'
      : Math.abs(response.signed) < response.response * 0.25
        ? 'mixed'
        : response.signed > 0 ? 'positive' : 'negative';
    cells.push({
      key: pairKey,
      inputKey,
      outputKey,
      strength,
      response: response.response,
      derivative: response.derivative,
      sign,
      example: response.example,
      nudge: response.nudge,
    });
  }

  const readGroups = new Map<string, ConcreteInput[]>();
  for (const read of reads.filter(item => item.category !== 'structure')) {
    const list = readGroups.get(read.groupKey) ?? [];
    list.push(read);
    readGroups.set(read.groupKey, list);
  }

  const analyzedByGroup = new Map<string, number>();
  for (const response of responses) {
    analyzedByGroup.set(
      response.input.groupKey,
      (analyzedByGroup.get(response.input.groupKey) ?? 0) + 1,
    );
  }

  const inputs = [...readGroups.entries()].map(([key, groupReads]) => ({
    key,
    label: groupReads[0].groupLabel,
    category: groupReads[0].category,
    reads: groupReads.length,
    analyzed: analyzedByGroup.get(key) ?? 0,
    importance: Math.max(
      0,
      ...cells.filter(cell => cell.inputKey === key).map(cell => cell.strength),
    ),
    example: groupReads[0].example,
  })).sort((a, b) => b.importance - a.importance || b.reads - a.reads);

  const visibleInputKeys = new Set(inputs.map(input => input.key));
  return {
    inputs,
    cells: cells.filter(cell => visibleInputKeys.has(cell.inputKey)),
  };
}

function buildStructuralInputs(reads: readonly ConcreteInput[]): InputGroup[] {
  const groups = new Map<string, ConcreteInput[]>();
  for (const read of reads.filter(item => item.category === 'structure')) {
    const list = groups.get(read.groupKey) ?? [];
    list.push(read);
    groups.set(read.groupKey, list);
  }

  return [...groups.entries()].map(([key, items]) => ({
    key,
    label: items[0].groupLabel,
    category: 'structure' as const,
    reads: items.length,
    analyzed: 0,
    importance: 0,
    example: items[0].example,
  }));
}

export function outputKeyForEffect(effect: Effect): string {
  switch (effect.kind) {
    case 'delta': return `delta.${effect.field}`;
    case 'transfer':
      if (effect.resource === 'cash' && effect.tax) return `transfer.cash.${effect.tax}Tax`;
      if (effect.resource === 'cash' && effect.service) return 'transfer.cash.patrol';
      return `transfer.${effect.resource}`;
    case 'water-transfer': return `water.${effect.from}.${effect.to}`;
    case 'repayDebt': return 'repayDebt.amount';
    case 'trade': return `trade.${effect.resource}.amount`;
    case 'budget': return 'budget.debtDelta';
    case 'event': return `event.${effect.key}`;
    case 'population-transfer': return 'population.transfer';
    case 'population-transition': return 'population.transition';
    case 'population-state': return 'population.state';
    case 'population-delta': return `population.${effect.cause}`;
  }
}

function buildFootprint(
  effects: readonly Effect[],
  model: DeepReadonly<Model>,
  allocated: Float64Array,
): { cells: FootprintCell[]; flows: FootprintFlow[] } {
  const activity = effectCellActivity(effects, model, allocated);
  const maxActivity = Math.max(0, ...activity.values());
  const outputsByCell = new Map<number, Map<string, number>>();
  const maximum = new Map<string, number>();
  const addOutput = (cell: number, key: string, value: number) => {
    if (value === 0) return;
    const outputs = outputsByCell.get(cell) ?? new Map<string, number>();
    const total = (outputs.get(key) ?? 0) + Math.abs(value);
    outputs.set(key, total);
    outputsByCell.set(cell, outputs);
    maximum.set(key, Math.max(maximum.get(key) ?? 0, total));
  };
  const flows: FootprintFlow[] = [];

  effects.forEach((effect, index) => {
    const amount = allocated[index];
    if ('amount' in effect && amount === 0) return;
    const outputKey = outputKeyForEffect(effect);
    if (effect.kind === 'delta' || effect.kind === 'water-transfer') {
      addOutput(effect.cell, outputKey, amount);
    } else if (effect.kind === 'transfer') {
      if (typeof effect.from === 'number') addOutput(effect.from, outputKey, amount);
      if (typeof effect.to === 'number') addOutput(effect.to, outputKey, amount);
      if (typeof effect.from === 'number' && typeof effect.to === 'number') {
        flows.push({
          key: `transfer:${index}`,
          from: effect.from,
          to: effect.to,
          outputKey,
          label: `${words(effect.resource)} flow`,
          amount, field: effect.resource,
          score: 0,
        });
      }
    } else if (effect.kind === 'trade') {
      addOutput(effect.from, outputKey, amount);
      addOutput(effect.to, outputKey, amount);
      // Price activity weighs each executed price by the amount that changed hands.
      addOutput(effect.from, `trade.${effect.resource}.price`, amount * effect.price);
      addOutput(effect.to, `trade.${effect.resource}.price`, amount * effect.price);
      flows.push({
        key: `trade:${index}`,
        from: effect.from,
        to: effect.to,
        outputKey,
        label: `${words(effect.resource)} trade`,
        amount, field: effect.resource,
        score: 0,
      });
    } else if (effect.kind === 'population-transfer') {
      addOutput(effect.from, outputKey, amount);
      addOutput(effect.to, outputKey, amount);
      flows.push({
        key: `population-transfer:${index}`,
        from: effect.from,
        to: effect.to,
        outputKey,
        label: 'Population group flow',
        amount, field: 'count',
        score: 0,
      });
    } else if (effect.kind === 'population-transition'
      || effect.kind === 'population-state' || effect.kind === 'population-delta') {
      if (effect.kind === 'population-delta') addOutput(effect.cell, outputKey, amount);
      else if (effect.kind === 'population-state') {
        for (const [field, delta] of Object.entries(effect.change)) addOutput(effect.cell, `${outputKey}.${field}`, amount * delta);
        const load = effect.grainDelivery;
        if (load && amount > 0) {
          const fraction = amount / effect.amount, kg = foodMassKg(load.amount) * fraction;
          addOutput(load.from, 'grain.delivered', kg);
          addOutput(load.to, 'grain.delivered', kg);
          flows.push({ key: `grain:${index}`, from: load.from, to: load.to, outputKey: 'grain.delivered',
            label: 'Delivered grain', amount: load.amount * fraction, field: 'foodTraded', score: 0 });
        }
      } else for (const field of Object.keys(effect.transition)) addOutput(effect.cell, `${outputKey}.${field}`, amount);
    } else if (effect.kind === 'event') {
      for (const cell of effect.evidence.cells) addOutput(cell, outputKey, 1);
    }
  });

  const maxFlow = Math.max(0, ...flows.map(flow => Math.abs(flow.amount)));
  for (const flow of flows) flow.score = Math.abs(flow.amount) / Math.max(maxFlow, 1e-12);

  return {
    cells: [...activity.entries()].map(([id, score]) => {
      const amounts = outputsByCell.get(id) ?? new Map<string, number>();
      return { id, score: score / Math.max(maxActivity, 1e-12), outputKeys: [...amounts.keys()],
        outputScores: Object.fromEntries([...amounts].map(([key, value]) => [key, value / maximum.get(key)!])) };
    }),
    flows,
  };
}

function compareModels(
  baseline: DeepReadonly<Model>,
  counterfactual: DeepReadonly<Model>,
): { changedCells: number; impacts: StateImpact[] } {
  let changedCells = 0;
  const totals = new Map<string, { absolute: number; baseline: number }>();
  const add = (label: string, difference: number, baselineValue: number) => {
    const current = totals.get(label) ?? { absolute: 0, baseline: 0 };
    current.absolute += Math.abs(difference);
    current.baseline += Math.abs(baselineValue);
    totals.set(label, current);
  };

  for (let index = 0; index < baseline.cells.length; index += 1) {
    const left = baseline.cells[index];
    const right = counterfactual.cells[index];
    let cellChanged = false;
    for (const field of MUTABLE_FIELDS) {
      const difference = left[field] - right[field];
      if (Math.abs(difference) > 1e-10) cellChanged = true;
      add(words(field), difference, left[field]);
    }
    if (cellChanged) changedCells += 1;
  }

  add('Treasury', baseline.treasury - counterfactual.treasury, baseline.treasury);
  add('Debt', baseline.debt - counterfactual.debt, baseline.debt);
  add('External Cash', baseline.externalCash - counterfactual.externalCash, baseline.externalCash);
  for (const field of Object.keys(baseline.budget) as (keyof Model['budget'])[]) {
    add(
      `Budget ${words(field)}`,
      baseline.budget[field] - counterfactual.budget[field],
      baseline.budget[field],
    );
  }

  const impacts = [...totals.entries()].map(([label, total]) => ({
    label,
    absolute: total.absolute,
    relative: total.absolute / Math.max(total.baseline, 1e-9),
  })).filter(impact => impact.absolute > 1e-9)
    .sort((a, b) => b.relative - a.relative);

  return { changedCells, impacts };
}

function compareTile(baseline: DeepReadonly<Model>, counterfactual: DeepReadonly<Model>, id: number, groupId?: number) {
  const impacts: StateImpact[] = [];
  function compare(field: Observation['field'], label: string, enabled: number, disabled: number) {
    const absolute = Math.abs(enabled - disabled);
    if (absolute <= 1e-10) return;
    impacts.push({ label, absolute, relative: absolute / Math.max(Math.abs(enabled), Math.abs(disabled), 1e-9),
      paired: { field, enabled, disabled } });
  }
  if (groupId === undefined) {
    for (const field of MUTABLE_FIELDS) compare(field, words(field), baseline.cells[id][field], counterfactual.cells[id][field]);
    const mean = (model: DeepReadonly<Model>, field: typeof POPULATION_STATE_FIELD_NAMES[number]) => {
      const groups = model.populationGroups[id];
      const population = groups.reduce((sum, group) => sum + group.count, 0);
      if (!population) return undefined;
      return groups.reduce((sum, group) => sum + group.count * readPopulationStateField(group, field), 0) / population;
    };
    for (const field of POPULATION_STATE_FIELD_NAMES) {
      const enabled = mean(baseline, field), disabled = mean(counterfactual, field);
      if (enabled !== undefined && disabled !== undefined) compare(field, `Resident mean · ${words(field)}`, enabled, disabled);
    }
    const departures = (model: DeepReadonly<Model>) => model.departures.reduce((sum, move) => sum + (move.cell === id ? move.count : 0), 0);
    compare('count', 'Residents who emigrated this month', departures(baseline), departures(counterfactual));
    const left = domesticMovementAt(baseline, id), right = domesticMovementAt(counterfactual, id);
    compare('count', 'Domestic arrivals', left.arrived, right.arrived);
    compare('count', 'Domestic departures', left.left, right.left);
    compare('cash', 'Cash arriving with residents', left.received, right.received);
    compare('cash', 'Cash leaving with residents', left.sent, right.sent);
  } else {
    // An ID from the starting world identifies the surviving part of that cohort on this tile.
    // A branch can move, merge or split the cohort. There is no per-person reading for an absent ID.
    const enabled = baseline.populationGroups[id].find(group => group.id === groupId);
    const disabled = counterfactual.populationGroups[id].find(group => group.id === groupId);
    compare('count', 'Cohort members here', enabled?.count ?? 0, disabled?.count ?? 0);
    if (enabled && disabled) {
      for (const field of POPULATION_STATE_FIELD_NAMES) {
        compare(field, words(field), readPopulationStateField(enabled, field), readPopulationStateField(disabled, field));
      }
      compare('employed', 'Employment', Number(enabled.employed), Number(disabled.employed));
    }
  }
  impacts.sort((a, b) => b.relative - a.relative);
  return { changedCells: impacts.length ? 1 : 0, impacts };
}

function* recordedPhases(trace: StepTrace): Generator<SettledPhase, Game> {
  for (const phase of trace.phases) yield { phase: phase.phase, model: phase.after };
  return trace.result;
}

export function buildDownstream(game: Game, rule: Rule, recorded?: StepTrace, cell?: number, group?: number): DownstreamStage[] {
  const stages: DownstreamStage[] = [];
  let enabled = recorded ? recordedPhases(recorded) : settledPhases(game);
  let disabled = settledPhases(game, rulesFor(game.model), rule.id);
  let measuring = false;
  for (const month of ['this', 'next'] as const) {
    let a = enabled.next(), b = disabled.next();
    while (!a.done && !b.done) {
      const { phase, model } = a.value;
      if (phase !== b.value.phase) throw new Error('Compared simulations reached different phases.');
      measuring ||= phase === rule.phase;
      if (measuring) {
        const { changedCells, impacts } = cell === undefined
          ? compareModels(model, b.value.model) : compareTile(model, b.value.model, cell, group);
        if (!stages.length || impacts.length) {
          stages.push({ key: `${month}:${phase}`, month: month === 'this' ? 'this month' : 'next month',
            phase, changedCells, impacts, magnitude: impacts[0]?.relative ?? 0 });
        }
      }
      a = enabled.next();
      b = disabled.next();
    }
    if (!a.done || !b.done) throw new Error('Compared simulations ended in different phases.');
    if (a.value.ended || b.value.ended || month === 'next') break;
    enabled = settledPhases(a.value);
    disabled = settledPhases(b.value);
  }
  return stages;
}

export function analyzeRule(
  game: Game,
  phase: PhaseTrace,
  ruleId: string,
  includeDownstream = true,
  cell?: number,
): RuleAnalysis | undefined {
  const rule = rulesFor(game.model).find(candidate => candidate.id === ruleId);
  if (!rule) return undefined;

  const tracked = runTrackedRule(game, phase, rule);
  const measured = effectsForTile(tracked.effects, cell);
  const selectedInputs = chooseInputs(tracked.reads, measured, phase.before, cell);
  const responses = concreteResponses(
    game,
    phase,
    rule,
    measured,
    selectedInputs,
    cell,
  );
  const outputs = buildOutputs(measured);
  const jacobian = buildJacobian(tracked.reads, responses, outputs);
  const recordedRule = phase.rules.find(item => item.id === ruleId)!;
  const footprint = buildFootprint(recordedRule.effects, phase.before, recordedRule.allocated);
  const responsivePaths: Record<string, string[]> = {};
  for (const { input, byOutput } of responses) {
    if (![...byOutput.values()].some(difference => difference.absolute > 1e-12)) continue;
    const path = input.path.replace(/^populationGroups\.(\d+)\.(\d+)\./, (_match, place, index) =>
      `populationGroups.${place}.g${phase.before.populationGroups[Number(place)][Number(index)].id}.`);
    (responsivePaths[input.groupKey] ??= []).push(`${input.source}:${path}`);
  }

  return {
    ruleId: rule.id,
    description: rule.description,
    phase: rule.phase,
    inputs: jacobian.inputs,
    structuralInputs: buildStructuralInputs(tracked.reads),
    outputs,
    jacobian: jacobian.cells,
    footprintCells: footprint.cells,
    footprintFlows: footprint.flows,
    downstream: includeDownstream ? buildDownstream(game, rule, undefined, cell) : [],
    analyzedReads: selectedInputs.length,
    totalReads: tracked.reads.filter(read => read.category !== 'structure').length,
    responsivePaths,
  };
}

export function effectTouchesTile(effect: Effect, id: number): boolean {
  if (effect.kind === 'population-state' && effect.grainDelivery) return effect.cell === id || effect.grainDelivery.from === id;
  if ('cell' in effect) return effect.cell === id;
  if ('from' in effect) return effect.from === id || effect.to === id;
  return effect.kind === 'event' && effect.evidence.cells.includes(id);
}
function effectsForTile(effects: readonly Effect[], cell?: number): readonly Effect[] {
  return cell === undefined ? effects : effects.filter(effect => effectTouchesTile(effect, cell));
}
