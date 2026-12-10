import { archetypeAt } from './archetypes';
import { residentIncomeTaxRate } from '../budget';
import { quantizeCohortFlow } from './resolution';
import { crowns, crownsPerPerson, crownsPerPersonMonth } from '../units';
import type { DeepReadonly, Effect, Mapxel, Model, PopulationGroup, Rule } from '../types';
import { takeHomePay } from './living-conditions';

/** Fictional overseas labor market. These are scenario inputs with economic units. */
export function openingForeignMarket(cells: readonly Mapxel[], neighbors: readonly number[][]) {
  const coasts = cells.filter(cell => cell.biome !== 'water' && neighbors[cell.id].length < 4);
  const port = coasts.reduce((best, cell) => cell.population > best.population ? cell : best);
  return {
    port: port.id,
    netPay: crownsPerPersonMonth(4),
    fare: crownsPerPerson(8),
    /** Probability of an overseas job offer for a mobile working-age resident in one month. */
    monthlyOfferChance: 0.009,
  };
}

export { takeHomePay } from './living-conditions';

/** Road distance in km to the international port. Unconnected islands have no route. */
export function distanceToPortKm(model: DeepReadonly<Model>): Float64Array {
  const distance = new Float64Array(model.cells.length).fill(Infinity);
  const queue = [model.foreignMarket.port];
  distance[queue[0]] = 0;
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const id = queue[cursor];
    for (const neighbor of model.neighbors[id]) {
      if (Number.isFinite(distance[neighbor])) continue;
      distance[neighbor] = distance[id] + 2; // side of a 4 km² mapxel
      queue.push(neighbor);
    }
  }
  return distance;
}

const INLAND_FARE_PER_PERSON_KM = 0.15; // crowns per passenger-kilometre
const JOB_CONTRACT_MONTHS = 12;

/** Expected overseas job leads heard by this whole cohort per month. A lead carries no commitment to move. */
export function monthlyOverseasJobLeads(model: DeepReadonly<Model>, group: DeepReadonly<PopulationGroup>): number {
  if (group.lifeStage !== 'adult' || group.occupation === null) return 0;
  const { mobility, communityAttachment } = archetypeAt(model.seed, group.archetype, model.archetypeModelVersion).traits;
  const relativeSearchEffort = 0.5 + (1 - group.wellbeing);
  return group.count * model.foreignMarket.monthlyOfferChance * relativeSearchEffort * mobility * (1 - communityAttachment);
}

// [I] MIGRATION-OVERSEAS1
export const foreignJobRule: Rule = {
  id: 'employment.overseas-offers', direction: 'mapxel-to-people', phase: 'border',
  description: 'Adults accept foreign work when a year of additional take-home pay covers a journey they can afford.',
  run({ model, random }) {
    const market = model.foreignMarket;
    if (market.monthlyOfferChance === 0) return [];
    const distances = distanceToPortKm(model), effects: Effect[] = [];
    for (const cell of model.cells) {
      if (!Number.isFinite(distances[cell.id]) || cell.population === 0) continue;
      const fare = market.fare + distances[cell.id] * INLAND_FARE_PER_PERSON_KM;
      const cashPerResident = cell.cash / cell.population;
      if (cashPerResident < fare) continue;
      for (const group of model.populationGroups[cell.id]) {
        if (group.wealth < fare) continue;
        const jobLeads = monthlyOverseasJobLeads(model, group);
        if (jobLeads === 0) continue;
        const homePay = takeHomePay(group.income, residentIncomeTaxRate(model, cell));
        const netGain = (market.netPay - homePay) * JOB_CONTRACT_MONTHS;
        if (netGain <= fare) continue;
        const expectedDepartures = Math.min(group.count, jobLeads * (model.policy.laws.freeMovement ? 1 : 0.08));
        const count = quantizeCohortFlow(expectedDepartures, group.count, random(cell.id, `foreign-offer:${group.id}`));
        if (count === 0) continue;
        effects.push({ kind: 'population-delta', cause: 'emigration', cell: cell.id, group: group.id, amount: count,
          evidence: { title: `Residents of ${cell.name} take work overseas`,
            detail: `This group's search intensity and the overseas labor market implied ${jobLeads.toFixed(2)} expected job leads this month. The overseas offer paid ₡${market.netPay.toFixed(2)} per worker per month after tax. Home earnings were ₡${homePay.toFixed(2)} after tax. Reaching the job cost ₡${fare.toFixed(2)} per person.`,
            cells: [cell.id], parents: model.society !== 'foundations' && group.income > 0
              ? ['policy:incomeTax', 'policy:law:freeMovement'] : ['policy:law:freeMovement'],
            reads: [{ cell: cell.id, group: group.id, field: 'income', label: 'Gross monthly earnings (crowns/person)' },
              { cell: cell.id, group: group.id, field: 'wealth', label: 'Reserves for passage (crowns/person)' },
              { cell: cell.id, group: group.id, field: 'wellbeing', label: 'Wellbeing at home (share)' }] } });
      }
    }
    return effects;
  },
};

// [I] MIGRATION-OVERSEASCASH1
export const departingSavingsRule: Rule = {
  id: 'households.move-savings-abroad', direction: 'people-to-mapxel', phase: 'borderAccounts',
  description: 'Residents who actually crossed the border take their available savings from the domestic pool.',
  run({ model }) {
    const byOrigin = new Map<number, number>();
    for (const departure of model.departures) {
      byOrigin.set(departure.cell, (byOrigin.get(departure.cell) ?? 0) + departure.count * departure.savingsPerPerson);
    }
    return [...byOrigin].map(([from, amount]) => ({
      kind: 'transfer' as const, resource: 'cash' as const, from, to: 'external' as const, amount: crowns(amount),
    }));
  },
};
