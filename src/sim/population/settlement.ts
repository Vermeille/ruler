import type { DeepReadonly, Effect, Model, PopulationGroup, PopulationStateField } from '../types';
import { crownsPerPerson, people } from '../units';
import { ARCHETYPE_COUNT } from './archetypes';
import {
  applyPopulationStateDelta,
  POPULATION_STATE_FIELDS,
  POPULATION_TRANSITION_FIELDS,
  populationStateFieldSpec,
  populationTransitionFieldSpec,
  validPopulationStateValue,
} from './fields';

type PopulationEffect = Extract<Effect, { kind: 'population-transfer' | 'population-transition' | 'population-state' | 'population-delta' }>;
type GroupEffect = Exclude<PopulationEffect, { kind: 'population-delta' }>
  | (Extract<PopulationEffect, { kind: 'population-delta' }> & { group: number; cause: 'death' | 'emigration' });

type Changes = Partial<Record<PopulationStateField, number>>;
type GroupLocation = {
  cell: number;
  index: number;
  group: DeepReadonly<PopulationGroup>;
  claimed?: number;
  exposure?: Changes;
};

// An exposure affecting everyone at the start of the phase is compatible
// with every other exposure and with the outcomes of individual choices.
function coversCohort(effect: GroupEffect, count: number): effect is Extract<GroupEffect, { kind: 'population-state' }> {
  return effect.kind === 'population-state' && effect.amount >= count && count > 0;
}

function sumChanges(total: Changes, change: Changes): Changes {
  for (const key in change) {
    const field = key as PopulationStateField;
    total[field] = (total[field] ?? 0) + change[field]!;
  }
  return total;
}

function groupIn(groups: Map<number, GroupLocation>, cell: number, id: number): GroupLocation {
  const found = groups.get(id);
  if (!found || found.cell !== cell) throw new Error(`Invalid population group ${id} in mapxel ${cell}.`);
  return found;
}

function isGroupEffect(effect: PopulationEffect): effect is GroupEffect {
  return effect.kind !== 'population-delta' || (effect.cause !== 'birth' && effect.group !== undefined);
}

function sourceCell(effect: GroupEffect): number {
  return effect.kind === 'population-transfer' ? effect.from : effect.cell;
}

function validatePopulationEffect(
  snapshot: DeepReadonly<Model>,
  effect: PopulationEffect,
  groups: Map<number, GroupLocation>,
  strictShape: boolean,
): GroupLocation | undefined {
  if (!Number.isFinite(effect.amount) || effect.amount < 0) throw new Error('Invalid population effect amount.');
  let location: GroupLocation | undefined;
  if (isGroupEffect(effect)) {
    if (effect.group === undefined) throw new Error('Population effect requires a group.');
    location = groupIn(groups, sourceCell(effect), effect.group);
  }
  if (effect.kind === 'population-transfer') {
    if (effect.from === effect.to || snapshot.cells[effect.to]?.biome === 'water' || !snapshot.cells[effect.to]) {
      throw new Error('Invalid population destination.');
    }
  } else if (effect.kind === 'population-transition' && strictShape) {
    let count = 0;
    for (const key in effect.transition) {
      count += 1;
      const spec = populationTransitionFieldSpec(key);
      const value = effect.transition[key as keyof typeof effect.transition];
      if (!spec || !spec.valid(value)) throw new Error('Invalid population transition.');
    }
    if (count === 0) throw new Error('Invalid population transition.');
  } else if (effect.kind === 'population-state' && strictShape) {
    let count = 0;
    for (const key in effect.change) {
      count += 1;
      const spec = populationStateFieldSpec(key);
      const value = effect.change[key as keyof typeof effect.change];
      if (!spec || typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error('Invalid population state change.');
      }
    }
    if (count === 0) throw new Error('Invalid population state change.');
  } else if (effect.kind === 'population-delta') {
    if (!snapshot.cells[effect.cell] || snapshot.cells[effect.cell].biome === 'water') throw new Error('Invalid population delta cell.');
    if (effect.cause === 'birth') {
      if (effect.group !== undefined || effect.archetype === undefined || !effect.state
        || !Number.isInteger(effect.archetype) || effect.archetype < 0 || effect.archetype >= ARCHETYPE_COUNT) {
        throw new Error('Birth requires an archetype and initial state.');
      }
      validateGroupState(effect.state);
    } else if ((effect.cause !== 'death' && effect.cause !== 'emigration') || effect.group === undefined) {
      throw new Error('Population outflow requires a source group and a known cause.');
    }
  }
  return location;
}

function validateGroupState(group: Omit<PopulationGroup, 'id' | 'archetype' | 'count'>): void {
  if (!group || !group.attitudes) throw new Error('Invalid initial population state.');
  const raw = group as unknown as Record<string, unknown>;
  const attitudes = group.attitudes as unknown as Record<string, unknown>;
  for (const [field, spec] of Object.entries(POPULATION_STATE_FIELDS)) {
    const value = spec.storage === 'attitudes' ? attitudes[field] : raw[field];
    if (!validPopulationStateValue(field as keyof typeof POPULATION_STATE_FIELDS, value)) {
      throw new Error('Invalid initial population state.');
    }
  }
  for (const [field, spec] of Object.entries(POPULATION_TRANSITION_FIELDS)) {
    if (!spec.valid(raw[field])) throw new Error('Invalid initial population state.');
  }
}

export interface PopulationPlan {
  snapshot: DeepReadonly<Model>;
  groups: Map<number, GroupLocation>;
  independent: boolean;
  sharedExposuresOnly: boolean;
}

export interface PopulationOutcome {
  actual: number;
  resultingGroup?: number;
  resultingGroups?: number[];
}

export function planPopulation(snapshot: DeepReadonly<Model>, effects: readonly PopulationEffect[]): PopulationPlan {
  const groups = new Map<number, GroupLocation>();
  let independent = true;
  let sharedExposuresOnly = effects.length > 0 && effects.every(effect => effect.kind === 'population-state');
  if (effects.length === 0) return { groups, independent, sharedExposuresOnly, snapshot };
  snapshot.populationGroups.forEach((cellGroups, cell) => {
    cellGroups.forEach((group, index) => groups.set(group.id, { cell, index, group }));
  });
  const strictShape = Object.isFrozen(snapshot);
  for (const effect of effects) {
    const location = validatePopulationEffect(snapshot, effect, groups, strictShape);
    if (!location || !isGroupEffect(effect)) continue;
    if (location.claimed !== undefined) independent = false;
    const count = location.group.count;
    const shared = coversCohort(effect, count);
    location.claimed = (location.claimed ?? 0) + (shared ? 0 : effect.amount);
    if (sharedExposuresOnly && shared && count > 1e-12) {
      location.exposure = sumChanges(location.exposure ?? {}, effect.change);
    } else {
      sharedExposuresOnly = false;
    }
  }
  return { groups, independent, sharedExposuresOnly, snapshot };
}

function cloneGroup(source: DeepReadonly<PopulationGroup>): PopulationGroup {
  return {
    ...source,
    attitudes: { ...source.attitudes },
  } as PopulationGroup;
}

function applyGroupChange(target: PopulationGroup, source: DeepReadonly<PopulationGroup>, effect?: GroupEffect, common?: Changes): void {
  if (effect?.kind === 'population-transition') Object.assign(target, effect.transition);
  const individual = effect?.kind === 'population-state' ? effect.change : undefined;
  const change = common && individual ? sumChanges({ ...common }, individual) : common ?? individual;
  if (!change) return;
  for (const field of Object.keys(change) as PopulationStateField[]) {
    applyPopulationStateDelta(target, source, field, change[field]!);
  }
}

function changedGroup(source: DeepReadonly<PopulationGroup>, effect: GroupEffect, common?: Changes): PopulationGroup {
  const group = cloneGroup(source);
  applyGroupChange(group, source, effect, common);
  return group;
}

function removeGroup(model: Model, cell: number, id: number): void {
  const groups = model.populationGroups[cell];
  const index = groups.findIndex(group => group.id === id);
  if (index >= 0) groups.splice(index, 1);
}

function changePopulation(model: Model, cell: number, amount: number): void {
  model.cells[cell].population = people(model.cells[cell].population + amount);
}

function settleOutflow(model: Model, plan: PopulationPlan, effect: Extract<GroupEffect, { kind: 'population-delta' }>, actual: number): void {
  changePopulation(model, effect.cell, -actual);
  if (effect.cause === 'death' && effect.foodDeprivation) {
    const site = model.cells[effect.cell];
    site.starvationDeaths = people(site.starvationDeaths + actual);
  }
  if (effect.cause !== 'emigration') return;
  const place = plan.snapshot.cells[effect.cell], group = plan.groups.get(effect.group)!.group;
  const available = Math.min(group.wealth, place.cash / Math.max(1e-12, place.population));
  model.diaspora = people(model.diaspora + actual);
  model.departures.push({ cell: effect.cell, group: group.id, archetype: group.archetype,
    count: people(actual), savingsPerPerson: crownsPerPerson(available) });
}

function addBirth(model: Model, effect: Extract<PopulationEffect, { kind: 'population-delta' }>, amount: number): number {
  const id = model.nextPopulationGroupId++;
  model.populationGroups[effect.cell].push({
    ...effect.state!,
    attitudes: { ...effect.state!.attitudes },
    id,
    archetype: effect.archetype!,
    count: amount,
  });
  changePopulation(model, effect.cell, amount);
  return id;
}

function stableSourceIndices(effects: readonly PopulationEffect[], plan: PopulationPlan): boolean {
  for (const effect of effects) {
    if (!isGroupEffect(effect)
      || effect.kind === 'population-state'
      || effect.kind === 'population-transition') continue;
    const source = plan.groups.get(effect.group)!.group;
    if (effect.amount >= source.count - 1e-9) return false;
  }
  return true;
}

function settleIndependentPopulation(
  model: Model,
  effects: readonly PopulationEffect[],
  plan: PopulationPlan,
): PopulationOutcome[] {
  const stableIndices = stableSourceIndices(effects, plan);
  const liveGroups = stableIndices ? undefined : new Map<number, PopulationGroup>();
  if (liveGroups) {
    model.populationGroups.forEach(cellGroups => cellGroups.forEach(group => liveGroups.set(group.id, group)));
  }
  const outcomes: PopulationOutcome[] = [];

  for (const effect of effects) {
    if (!isGroupEffect(effect)) {
      const id = addBirth(model, effect, effect.amount);
      outcomes.push({ actual: effect.amount, resultingGroup: id });
      continue;
    }

    const cell = sourceCell(effect);
    const location = plan.groups.get(effect.group)!;
    const source = location.group;
    const live = stableIndices
      ? model.populationGroups[location.cell][location.index]
      : liveGroups!.get(effect.group)!;
    if (!live || live.id !== effect.group) throw new Error(`Population group ${effect.group} moved during settlement.`);
    const actual = Math.min(effect.amount, source.count);
    const outcome: PopulationOutcome = { actual };

    if (actual <= 1e-12) {
      outcomes.push(outcome);
      continue;
    }

    if (effect.kind === 'population-delta') {
      live.count = Math.max(0, source.count - actual);
      settleOutflow(model, plan, effect, actual);
      if (live.count <= 1e-12) removeGroup(model, cell, live.id);
      outcomes.push(outcome);
      continue;
    }

    const whole = Math.abs(source.count - actual) <= 1e-9;
    if (whole) {
      if (effect.kind === 'population-transfer') {
        removeGroup(model, cell, live.id);
        model.populationGroups[effect.to].push(live);
        changePopulation(model, cell, -actual);
        changePopulation(model, effect.to, actual);
      } else {
        applyGroupChange(live, source, effect);
      }
      outcome.resultingGroup = live.id;
      outcomes.push(outcome);
      continue;
    }

    live.count = Math.max(0, source.count - actual);
    const child = changedGroup(source, effect);
    child.id = model.nextPopulationGroupId++;
    child.count = actual;
    outcome.resultingGroup = child.id;
    const destination = effect.kind === 'population-transfer' ? effect.to : cell;
    model.populationGroups[destination].push(child);
    if (effect.kind === 'population-transfer') {
      changePopulation(model, cell, -actual);
      changePopulation(model, destination, actual);
    }
    outcomes.push(outcome);
  }

  return outcomes;
}

/** Settle all requests from phase-start groups. New children are never source groups in this phase. */
export function settlePopulation(
  model: Model,
  effects: readonly PopulationEffect[],
  plan: PopulationPlan,
): PopulationOutcome[] {
  if (effects.length === 0) return [];
  // With only shared exposures, every recipient keeps its identity and place.
  if (plan.sharedExposuresOnly) {
    for (const { cell, index, group, exposure } of plan.groups.values()) {
      if (exposure) applyGroupChange(model.populationGroups[cell][index], group, undefined, exposure);
    }
    return effects.map(effect => {
      const id = (effect as Extract<PopulationEffect, { kind: 'population-state' }>).group;
      return { actual: plan.groups.get(id)!.group.count, resultingGroup: id };
    });
  }
  if (plan.independent) return settleIndependentPopulation(model, effects, plan);

  const liveGroups = new Map<number, PopulationGroup>();
  model.populationGroups.forEach(cellGroups => cellGroups.forEach(group => liveGroups.set(group.id, group)));
  const actuals = effects.map(effect => {
    if (!isGroupEffect(effect)) return effect.amount;
    const location = groupIn(plan.groups, sourceCell(effect), effect.group);
    const source = location.group;
    if (coversCohort(effect, source.count)) return source.count;
    const demand = location.claimed ?? 0;
    return effect.amount * Math.min(1, source.count / Math.max(1e-12, demand));
  });
  const outcomes: PopulationOutcome[] = actuals.map(actual => ({ actual }));
  const byGroup = new Map<number, number[]>();
  effects.forEach((effect, index) => {
    if (!isGroupEffect(effect)) return;
    const indices = byGroup.get(effect.group) ?? [];
    indices.push(index);
    byGroup.set(effect.group, indices);
  });

  for (const indices of byGroup.values()) {
    const first = effects[indices[0]] as GroupEffect;
    const cell = sourceCell(first);
    const source = groupIn(plan.groups, cell, first.group).group;
    const live = liveGroups.get(first.group)!;
    const claims: number[] = [], exposures: number[] = [];
    let common: Changes | undefined;
    for (const index of indices) {
      const effect = effects[index] as GroupEffect;
      if (coversCohort(effect, source.count)) {
        common = sumChanges(common ?? {}, effect.change);
        exposures.push(index);
      } else claims.push(index);
    }
    const consumed = claims.reduce((sum, index) => sum + actuals[index], 0);
    const only = claims.length === 1 ? effects[claims[0]] as GroupEffect : undefined;
    const whole = Math.abs(source.count - consumed) <= 1e-9;

    if (whole && only && only.kind !== 'population-delta') {
      if (only.kind === 'population-transfer') {
        removeGroup(model, cell, live.id);
        model.populationGroups[only.to].push(live);
        changePopulation(model, cell, -consumed);
        changePopulation(model, only.to, consumed);
      }
      applyGroupChange(live, source, only, common);
      outcomes[claims[0]].resultingGroup = live.id;
      for (const index of exposures) outcomes[index].resultingGroup = live.id;
      continue;
    }

    live.count = Math.max(0, source.count - consumed);
    const survivors: number[] = [];
    if (live.count > 1e-12 && common) {
      applyGroupChange(live, source, undefined, common);
      survivors.push(live.id);
    }
    let survivingCount = live.count;
    claims.forEach(index => {
      const effect = effects[index] as GroupEffect;
      const amount = actuals[index];
      if (amount <= 1e-12) return;
      if (effect.kind === 'population-delta') {
        settleOutflow(model, plan, effect, amount);
        return;
      }
      const child = changedGroup(source, effect, common);
      child.id = model.nextPopulationGroupId++;
      outcomes[index].resultingGroup = child.id;
      child.count = amount;
      if (common) {
        survivors.push(child.id);
        survivingCount += amount;
      }
      const destination = effect.kind === 'population-transfer' ? effect.to : cell;
      model.populationGroups[destination].push(child);
      if (effect.kind === 'population-transfer') {
        changePopulation(model, cell, -amount);
        changePopulation(model, destination, amount);
      }
    });
    for (const index of exposures) {
      outcomes[index].actual = survivingCount;
      if (survivors.length === 1) outcomes[index].resultingGroup = survivors[0];
      else outcomes[index].resultingGroups = survivors;
    }
    if (live.count <= 1e-12) removeGroup(model, cell, live.id);
  }

  effects.forEach((effect, index) => {
    if (effect.kind !== 'population-delta' || effect.cause !== 'birth' || actuals[index] <= 0) return;
    outcomes[index].resultingGroup = addBirth(model, effect, actuals[index]);
  });
  return outcomes;
}
