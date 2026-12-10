import { POPULATION_STATE_FIELD_NAMES } from '../population/fields';
import { domesticMoveKey } from '../population/domestic-moves';
import { PATROL_PAY_PER_HOUR } from '../patrols';
import { TAX_RECEIPTS } from '../map-fields';
import { millimetres, waterVolumeOnMapxel } from '../units';
import {
  EVENT_LEVEL_MAGNITUDE,
  type Cause,
  type DeepReadonly,
  type Effect,
  type Evidence,
  type Game,
  type Model,
  type SimulationEvent,
} from '../types';

type PopulationEffect = Extract<Effect, {
  kind: 'population-transfer' | 'population-transition' | 'population-state' | 'population-delta'
}>;
const GROUP_OBSERVATIONS = [...POPULATION_STATE_FIELD_NAMES, 'count', 'employed', 'lifeStage', 'occupation'] as const;
const movedPeople = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 });

export function recordCause(
  game: Game,
  snapshot: DeepReadonly<Model>,
  rule: string,
  evidence: Evidence,
  magnitude: number,
  provenance = game.provenance,
  event?: SimulationEvent,
): string {
  const parents = new Set<string>();

  function observe(key: string) {
    const sources = provenance[key];
    if (Array.isArray(sources)) sources.forEach(id => parents.add(id));
    else if (sources) parents.add(sources);
  }
  for (const key of evidence.parents ?? []) observe(key);

  const observations = (evidence.reads ?? []).map(read => {
    const key = 'group' in read ? `group:${read.group}:${read.field}` : `${read.cell}:${read.field}`;
    observe(key);

    if ('group' in read) {
      const group = snapshot.populationGroups[read.cell]?.find(item => item.id === read.group);
      if (!group) throw new Error(`Evidence references unknown population group ${read.group}.`);
      const value = read.field in group.attitudes
        ? group.attitudes[read.field as keyof typeof group.attitudes]
        : Number(group[read.field as keyof typeof group]);
      return { ...read, value };
    }

    return {
      ...read,
      value: snapshot.cells[read.cell][read.field],
    };
  });

  const id = `c${game.model.tick}-${game.causes.length}`;
  const cause: Cause = {
    id,
    tick: game.model.tick,
    rule,
    title: evidence.title,
    detail: evidence.detail,
    cells: [...evidence.cells],
    parents: [...parents],
    observations,
    magnitude,
    ...(event ? { event } : {}),
  };

  game.causes.push(cause);
  return id;
}

/**
 * Causal records created inside a phase only see provenance that existed at phase start.
 * Writes are buffered until commit so simultaneous effects cannot causally depend on one another.
 */
export function createPhaseCausality(
  game: Game,
  snapshot: DeepReadonly<Model>,
) {
  const provenance = game.provenance;
  const recordedEvidence = new WeakMap<Evidence, { rule: string; id: string }>();
  const writes = new Map<string, string | Set<string>>();
  const splitFrom = new Map<number, number>();
  function addWrite(key: string, id: string) {
    const previous = writes.get(key);
    if (!previous) writes.set(key, id);
    else if (typeof previous !== 'string') previous.add(id);
    else if (previous !== id) writes.set(key, new Set([previous, id]));
  }
  const eventIds = new Map<string, string>();
  const pendingEventLinks: { eventKey: string; provenanceKey: string }[] = [];

  const linkToEvent = (eventKey: string, provenanceKey: string) => {
    const eventId = eventIds.get(eventKey);
    if (eventId) addWrite(provenanceKey, eventId);
    else pendingEventLinks.push({ eventKey, provenanceKey });
  };

  function recordEvent(rule: string, effect: Extract<Effect, { kind: 'event' }>): void {
    const causeId = recordCause(
      game, snapshot, rule, effect.evidence, EVENT_LEVEL_MAGNITUDE[effect.event.level], provenance,
      effect.event,
    );
    eventIds.set(effect.key, causeId);
    game.lastEvents[effect.key] = game.model.tick;
  }

  function recordEffect(rule: string, effect: Effect, actual: number): void {
    const movingCash = effect.kind === 'transfer' && effect.resource === 'cash' && effect.domesticMove !== undefined;
    if (!('evidence' in effect) || !effect.evidence || (!movingCash && Math.abs(actual) <= 1e-9)) return;
    // One observed shipment or harvest may write a stock and its monthly flow.
    const recorded = recordedEvidence.get(effect.evidence);
    let causeId = recorded?.rule === rule ? recorded.id : undefined;
    if (!causeId) {
      let evidence = effect.evidence;
      if (effect.kind === 'water-transfer') {
        const volume = waterVolumeOnMapxel(millimetres(actual));
        evidence = { ...evidence, detail: `${evidence.detail} The settled flow was ${actual.toFixed(2)} mm (${volume.toLocaleString('en-US', { maximumFractionDigits: 1 })} m³ on this mapxel).` };
      }
      if (movingCash) {
        evidence = { ...evidence, detail: `${evidence.detail} Of the ₡${effect.amount.toFixed(2)} claimed, ₡${actual.toFixed(2)} reached the destination.` };
      }
      if (effect.kind === 'transfer' && effect.resource === 'cash' && effect.service === 'patrolHours') {
        evidence = { ...evidence, detail: `${evidence.detail} The treasury paid ₡${actual.toFixed(2)} in wages for ${(actual / PATROL_PAY_PER_HOUR).toFixed(2)} officer-hours.` };
      }
      if (effect.kind === 'transfer' && effect.resource === 'cash' && effect.tax) {
        evidence = { ...evidence, detail: `${evidence.detail} The treasury received ₡${actual.toFixed(2)} in ${effect.tax} tax.` };
      }
      causeId = recordCause(game, snapshot, rule, evidence, Math.abs(actual), provenance);
    }
    recordedEvidence.set(effect.evidence, { rule, id: causeId });
    if (actual === 0) return;

    if (effect.kind === 'delta') {
      addWrite(`${effect.cell}:${effect.field}`, causeId);
    }
    if (effect.kind === 'water-transfer') {
      if (effect.from !== 'precipitationMm') addWrite(`${effect.cell}:${effect.from}`, causeId);
      addWrite(`${effect.cell}:${effect.to}`, causeId);
    }

    if (effect.kind === 'transfer' || effect.kind === 'trade') {
      if (effect.kind === 'transfer' && effect.resource === 'cash' && effect.service) addWrite(`${effect.to}:${effect.service}`, causeId);
      if (effect.kind === 'transfer' && effect.resource === 'cash' && effect.tax) addWrite(`${effect.from}:${TAX_RECEIPTS[effect.tax]}`, causeId);
      for (const cell of [effect.from, effect.to]) {
        if (typeof cell !== 'number') continue;
        addWrite(`${cell}:${effect.resource}`, causeId);
        if (effect.kind === 'trade') addWrite(`${cell}:cash`, causeId);
        if (effect.kind === 'trade' && effect.resource === 'food') addWrite(`${cell}:foodTraded`, causeId);
      }
    }
  }

  function linkEventDelta(effect: Extract<Effect, { kind: 'delta' }>): void {
    if (!effect.eventKey) return;
    linkToEvent(effect.eventKey, `${effect.cell}:${effect.field}`);
  }

  function recordPopulation(
    rule: string,
    effect: PopulationEffect,
    actual: number,
    resultingGroup?: number,
    resultingGroups?: number[],
    domesticMove?: number,
  ): void {
    if ('group' in effect && effect.group !== undefined) {
      if (resultingGroups) {
        for (const id of resultingGroups) if (id !== effect.group) splitFrom.set(id, effect.group);
      } else if (resultingGroup !== undefined && resultingGroup !== effect.group) {
        splitFrom.set(resultingGroup, effect.group);
      }
    }
    if (!effect.evidence && domesticMove === undefined && !(effect.kind === 'population-state' && effect.eventKey)) return;
    const fields = effect.kind === 'population-state' ? Object.keys(effect.change)
      : effect.kind === 'population-transition' ? Object.keys(effect.transition)
        : ['count'];
    const groups = resultingGroups ?? (resultingGroup === undefined ? [] : [resultingGroup]);
    if (effect.kind === 'population-state' && effect.eventKey) {
      for (const group of groups) for (const field of fields) linkToEvent(effect.eventKey, `group:${group}:${field}`);
    }

    let evidence = effect.evidence;
    if (effect.kind === 'population-transfer' && domesticMove !== undefined) {
      const base = evidence ?? { title: `Residents of ${snapshot.cells[effect.from].name} relocate to ${snapshot.cells[effect.to].name}`,
        detail: `Group #${effect.group} sought to relocate.`, cells: [effect.from, effect.to] };
      evidence = { ...base, detail: `${base.detail} Of ${movedPeople.format(effect.amount)} residents seeking to move, ${movedPeople.format(actual)} arrived.` };
    }
    if (!evidence || actual <= (domesticMove === undefined ? 1e-9 : 0)) return;
    const causeId = recordCause(game, snapshot, rule, evidence, actual, provenance);
    if (domesticMove !== undefined) addWrite(domesticMoveKey(snapshot.tick, domesticMove), causeId);
    if (effect.kind === 'population-delta') addWrite(`${effect.cell}:population`, causeId);
    if (effect.kind === 'population-transfer') {
      addWrite(`${effect.from}:population`, causeId);
      addWrite(`${effect.to}:population`, causeId);
    }
    for (const group of groups) for (const field of fields) addWrite(`group:${group}:${field}`, causeId);
  }

  function commit(): void {
    for (const { eventKey, provenanceKey } of pendingEventLinks) {
      const eventId = eventIds.get(eventKey);
      if (eventId) addWrite(provenanceKey, eventId);
    }
    for (const [child, source] of splitFrom) {
      for (const field of GROUP_OBSERVATIONS) {
        const key = `group:${child}:${field}`;
        const earlier = provenance[`group:${source}:${field}`];
        if (earlier && !writes.has(key)) provenance[key] = earlier;
      }
    }
    for (const [key, sources] of writes) provenance[key] = typeof sources === 'string' ? sources : [...sources];
  }

  // The merged representative averages both histories. Keep both sets of recorded contributors.
  function mergeGroups(removed: number, survivor: number): void {
    for (const field of GROUP_OBSERVATIONS) {
      const oldKey = `group:${removed}:${field}`, key = `group:${survivor}:${field}`;
      const incoming = provenance[oldKey];
      if (!incoming) continue;
      const existing = provenance[key];
      if (!existing) provenance[key] = incoming;
      else if (existing !== incoming) {
        const ids = new Set([existing, incoming].flat());
        provenance[key] = ids.size === 1 ? [...ids][0] : [...ids];
      }
      delete provenance[oldKey];
    }
  }
  return { recordEvent, recordEffect, linkEventDelta, recordPopulation, commit, mergeGroups };
}
