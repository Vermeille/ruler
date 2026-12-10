import { clamp } from '../math';
import { resolveStepCache } from '../step-cache';
import type {
  DeepReadonly,
  Effect,
  Mapxel,
  Model,
  PopulationGroup,
  Rule,
  Sector,
} from '../types';
import { viableJobs } from '../rules/wages';
import { archetypeAt } from './archetypes';

export type SectorViability = Record<Sector, number>;

// Scores span 0–1. At twelve decimal places, roundoff from averaging equivalent cohorts is a tie.
const PRIORITY_RESOLUTION = 1e-12;

export function viabilityOf(
  cell: DeepReadonly<Mapxel>,
  model: DeepReadonly<Model>,
  averageWorkerHealth: number,
): SectorViability {
  return {
    agriculture: viableJobs(cell, model, 'agriculture', averageWorkerHealth),
    manufacturing: viableJobs(cell, model, 'manufacturing', averageWorkerHealth),
    services: viableJobs(cell, model, 'services', averageWorkerHealth),
    sports: viableJobs(cell, model, 'sports', averageWorkerHealth),
  };
}

function desiredEmployedAdults(
  cell: DeepReadonly<Mapxel>,
  model: DeepReadonly<Model>,
  adults: readonly DeepReadonly<PopulationGroup>[],
  viability: SectorViability,
): number {
  const capacity = adults.reduce((sum, group) => {
    if (!group.occupation) return sum;
    return sum + group.count * viability[group.occupation];
  }, 0);
  const ordinaryDemand = clamp(
    0.98
      - (1 - cell.businessHealth) * 0.35
      - model.policy.businessTax * 0.12
      - (1 - cell.foodSecurity) * 0.05,
    0.45,
    0.99,
  );
  return capacity * ordinaryDemand;
}

function employmentTransitions(
  cell: DeepReadonly<Mapxel>,
  model: DeepReadonly<Model>,
  viability: SectorViability,
): Effect[] {
  const adults = model.populationGroups[cell.id].filter(group => group.lifeStage === 'adult');
  if (!adults.length) return [];

  const employed = adults.reduce(
    (sum, group) => sum + (group.employed ? group.count : 0),
    0,
  );
  const target = desiredEmployedAdults(cell, model, adults, viability);
  const change = target - employed;
  if (Math.abs(change) < 0.25) return [];

  const losingJobs = change < 0;
  let remaining = Math.abs(change);
  const candidates = adults
    .filter(group => group.employed === losingJobs)
    .map(group => {
      const archetype = archetypeAt(model.seed, group.archetype, model.archetypeModelVersion);
      const sectorViability = group.occupation ? viability[group.occupation] : 0;
      const score = losingJobs
        ? (1 - sectorViability) * 0.6
          + (1 - group.education) * 0.2
          + (1 - archetype.traits.adaptability) * 0.2
        : sectorViability * 0.45
          + archetype.traits.adaptability * 0.3
          + group.education * 0.25;
      return { group, priority: Math.round(score / PRIORITY_RESOLUTION) };
    })
    .sort((a, b) => b.priority - a.priority || a.group.id - b.group.id);

  const effects: Effect[] = [];
  for (const { group } of candidates) {
    if (remaining <= 1e-9) break;
    const amount = Math.min(group.count, remaining);
    effects.push({
      kind: 'population-transition',
      cell: cell.id,
      group: group.id,
      amount,
      transition: { employed: !losingJobs },
      evidence: amount >= 1 && model.tick % 3 === 0
        ? {
            title: `${cell.name}: ${losingJobs ? 'workers lose jobs' : 'residents find work'}`,
            detail: `${amount.toFixed(1)} residents of archetype #${group.archetype} ${losingJobs ? 'lose employment' : 'enter employment'} because local firms can support a different number of jobs. Adaptability, education, and occupation viability decide who is affected.`,
            cells: [cell.id],
            reads: [
              { cell: cell.id, group: group.id, field: 'employed', label: 'Starting employment status' },
              { cell: cell.id, field: 'businessHealth', label: 'Business viability' },
            ],
            parents: ['policy:minimumWage', 'policy:businessTax'],
          }
        : undefined,
    });
    remaining -= amount;
  }
  return effects;
}

/** Firms create job capacity in the world; actual residents gain or lose employment here. */
// [I] EMPLOYMENT-WAGE1
// [I] EMPLOYMENT-DEMAND1
// [I] EMPLOYMENT-LAYOFF1
// [I] EMPLOYMENT-HIRING1
export const populationEmploymentRule: Rule = {
  id: 'population.employment',
  direction: 'mapxel-to-people',
  phase: 'society',
  description: 'Local job capacity changes the employment status of actual adult population groups.',
  run({ model, cache }) {
    const peopleCache = resolveStepCache(model, cache);
    const effects: Effect[] = [];
    for (const cell of model.cells) {
      if (cell.biome === 'water') continue;
      effects.push(...employmentTransitions(
        cell,
        model,
        viabilityOf(cell, model, peopleCache.peopleByCell[cell.id].averageHealth),
      ));
    }
    return effects;
  },
};
