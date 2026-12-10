import { clamp } from '../math';
import { residentIncomeTaxRate } from '../budget';
import { resolveStepCache } from '../step-cache';
import type {
  Archetype,
  DeepReadonly,
  Evidence,
  Mapxel,
  Model,
  PopulationGroup,
  Rule,
  StepCache,
} from '../types';
import { isLand } from '../rules/helpers';
import { archetypeAt } from './archetypes';
import { domesticMoveKey, movingCashClaim } from './domestic-moves';
import { viabilityOf } from './employment';
import { quantizeCohortFlow } from './resolution';
import { cultureAccess, foodAccess, housingAccess, localEarnings, needWeights, purchasingPower, takeHomePay } from './living-conditions';

type MigrationRandom = (cell: number, channel?: string) => number;

type PlannedMigration = {
  from: number;
  to: number;
  group: number;
  amount: number;
  evidence?: Evidence;
};

function migrationAppeal(
  group: DeepReadonly<PopulationGroup>,
  archetype: Archetype,
  cell: DeepReadonly<Mapxel>,
  population: number,
  communityMood: number,
  jobChance: number,
  culture: number,
  atHome: boolean,
  incomeTax: number,
): number {
  const employment = atHome ? (group.employed ? 1 : 0.2) : 0.2 + jobChance * 0.8;
  const expectedIncome = atHome
    ? group.income
    : localEarnings(cell.output, population, group.education) * jobChance;
  const purchasing = purchasingPower(takeHomePay(expectedIncome, incomeTax), group.wealth, cell.price);
  const food = foodAccess(cell.foodSecurity, cell.price, group.wealth);
  const health = atHome ? group.health : cell.health;
  const needs = needWeights(archetype.needs);
  const lived = needs.food * food
    + needs.income * purchasing
    + needs.employment * employment
    + needs.health * health
    + needs.safety * (1 - cell.crime)
    + needs.housing * housingAccess(population)
    + needs.education * cell.education
    + needs.environment * (1 - cell.pollution)
    + needs.culture * culture;

  return lived + communityMood * 0.25;
}

function planMigration(
  model: DeepReadonly<Model>,
  cache: DeepReadonly<StepCache>,
  random: MigrationRandom,
): PlannedMigration[] {
  if (model.tick % 3 !== 0) return [];

  const planned: PlannedMigration[] = [];
  const culture = cultureAccess(model);
  const viability = model.cells.map(cell => (
    cell.biome === 'water'
      ? undefined
      : viabilityOf(cell, model, cache.peopleByCell[cell.id].averageHealth)
  ));

  for (const from of model.cells) {
    if (!isLand(from)) continue;
    const originPeople = cache.peopleByCell[from.id];
    const originViability = viability[from.id]!;

    for (const group of model.populationGroups[from.id]) {
      if (group.lifeStage !== 'adult' || group.count <= 0) continue;

      const archetype = archetypeAt(model.seed, group.archetype, model.archetypeModelVersion);
      const originJobChance = group.occupation ? originViability[group.occupation] : 0.5;
      const originAppeal = migrationAppeal(
        group,
        archetype,
        from,
        originPeople.population,
        group.wellbeing,
        originJobChance,
        culture,
        true,
        residentIncomeTaxRate(model, from),
      );
      let bestCell: DeepReadonly<Mapxel> | undefined;
      let bestAdvantage = -Infinity;

      for (const neighborId of model.neighbors[from.id]) {
        const to = model.cells[neighborId];
        if (to.biome === 'water') continue;
        const destinationPeople = cache.peopleByCell[to.id];
        const jobChance = group.occupation ? viability[to.id]![group.occupation] : 0.5;
        const advantage = migrationAppeal(
          group,
          archetype,
          to,
          destinationPeople.population,
          destinationPeople.averageWellbeing,
          jobChance,
          culture,
          false,
          residentIncomeTaxRate(model, to),
        ) - originAppeal;
        if (
          advantage > bestAdvantage
          || (advantage === bestAdvantage && bestCell && to.id < bestCell.id)
        ) {
          bestCell = to;
          bestAdvantage = advantage;
        }
      }
      if (!bestCell || bestAdvantage <= 0) continue;

      const means = clamp(group.wealth / 10, 0.2, 1);
      const hardship = 1 + (1 - group.wellbeing) * 0.4 + (group.employed ? 0 : 0.25);
      const propensity = (0.2 + archetype.traits.mobility)
        * (1 - archetype.traits.communityAttachment * 0.75)
        * means
        * hardship;
      const freedomMultiplier = model.policy.laws.freeMovement ? 1 : 0.08;
      const rate = Math.min(0.009, bestAdvantage * 0.021 * propensity) * freedomMultiplier;
      const desiredAmount = group.count * rate;
      if (desiredAmount <= 1e-9) continue;

      const amount = quantizeCohortFlow(
        desiredAmount,
        group.count,
        random(from.id, `migration-cohort:${group.id}:${bestCell.id}`),
      );
      if (amount <= 1e-9) continue;

      planned.push({
        from: from.id,
        to: bestCell.id,
        group: group.id,
        amount,
        evidence: amount >= 0.5
          ? {
              title: `${from.name}: archetype #${group.archetype} moves toward ${bestCell.name}`,
              detail: 'The group preferred the destination given its employment, reserves, community ties and local living conditions.',
              cells: [from.id, bestCell.id],
              reads: [
                { cell: from.id, group: group.id, field: 'wealth', label: 'Group reserves' },
                { cell: from.id, group: group.id, field: 'wellbeing', label: 'Group wellbeing' },
                { cell: from.id, group: group.id, field: 'employed', label: 'Current employment' },
                { cell: bestCell.id, field: 'price', label: 'Destination prices' },
                { cell: bestCell.id, field: 'foodSecurity', label: 'Destination food access' },
              ],
              parents: ['policy:law:freeMovement'],
            }
          : undefined,
      });
    }
  }

  return planned;
}

// [I] MIGRATION-NEEDS1
// [I] MIGRATION-MOOD1
// [I] MIGRATION-LOCAL1
// [I] MIGRATION-MEANS1
// [I] MIGRATION-ROOTS1
// [I] MIGRATION-FREEDOM1
export const migrationRule: Rule = {
  id: 'population.migration',
  direction: 'mapxel-to-people',
  randomNamespace: 'population.migration',
  phase: 'migration',
  description: 'Each quarter, adult groups evaluate nearby places and move when another place better fits their needs and circumstances.',
  run({ model, cache, random }) {
    const peopleCache = resolveStepCache(model, cache);
    return planMigration(model, peopleCache, random).map(move => ({
      kind: 'population-transfer' as const,
      group: move.group,
      from: move.from,
      to: move.to,
      amount: move.amount,
      evidence: move.evidence,
    }));
  },
};

/** Moving residents carry a proportional share of pooled private reserves to the destination. */
// [I] MIGRATION-CASH1
export const migrationCashRule: Rule = {
  id: 'population.migration-cash',
  direction: 'people-to-mapxel',
  phase: 'migrationAccounts',
  description: 'The residents who move carry a proportional share of local private cash with them.',
  run({ model }) {
    return model.domesticMoves.flatMap((move, entry) => move.cashPaid > 0 || move.cashPerPerson === 0 ? [] : [{
      kind: 'transfer' as const,
      from: move.from,
      to: move.to,
      resource: 'cash' as const,
      amount: movingCashClaim(move),
      domesticMove: entry,
      evidence: {
        title: 'Moving households take their share of local reserves',
        detail: `Group #${move.group} moved with a claim of ₡${move.cashPerPerson.toFixed(2)} per resident, based on the private cash at its origin when it left.`,
        cells: [move.from, move.to], parents: [domesticMoveKey(model.tick, entry)],
      },
    }]);
  },
};
