import { clamp } from './math';
import { quantizeCohortFlow } from './population/resolution';
import type { DeepReadonly, Effect, Model, Rule } from './types';
import { crowns, kilograms, MONTHLY_STAPLE_KG } from './units';

type PopulationChange = Extract<Effect, { kind: 'population-transfer' | 'population-transition' | 'population-state' | 'population-delta' }>;

/** Split the estates of actual deaths over surviving residents. An empty settlement retains an unclaimed estate. */
export function settleEstates(model: Model, before: DeepReadonly<Model>, changes: readonly PopulationChange[], allocations: readonly { actual: number }[]): void {
  const amounts = new Map<number, { cash: number; kg: number; cost: number }>();
  changes.forEach((effect, index) => {
    if (effect.kind !== 'population-delta' || effect.cause !== 'death') return;
    const count = allocations[index].actual;
    if (count === 0) return;
    const former = before.populationGroups[effect.cell].find(group => group.id === effect.group)!;
    const estate = amounts.get(effect.cell) ?? { cash: 0, kg: 0, cost: 0 };
    estate.cash += count * former.wealth;
    estate.kg += count * (former.grainStockKgPerPerson ?? 0);
    estate.cost += count * (former.grainInventoryCostPerPerson ?? 0);
    amounts.set(effect.cell, estate);
  });
  for (const [cell, estate] of amounts) {
    const survivors = model.populationGroups[cell];
    const people = survivors.reduce((total, group) => total + group.count, 0);
    if (people > 0) {
      for (const group of survivors) {
        group.wealth += estate.cash / people;
        group.grainStockKgPerPerson = (group.grainStockKgPerPerson ?? 0) + estate.kg / people;
        group.grainInventoryCostPerPerson = (group.grainInventoryCostPerPerson ?? 0) + estate.cost / people;
      }
    } else {
      const old = model.unclaimedEstates?.[cell];
      model.unclaimedEstates = { ...model.unclaimedEstates, [cell]: { cash: crowns((old?.cash ?? 0) + estate.cash),
        grainKg: kilograms((old?.grainKg ?? 0) + estate.kg), grainCost: crowns((old?.grainCost ?? 0) + estate.cost) } };
    }
  }
}

// [I] AGRARIAN-HUNGER1
export const missedMealsRule: Rule = {
  id: 'food.missed-rations', direction: 'people-to-people', phase: 'experience',
  description: 'Each group remembers how many full-ration days it missed. A fully fed month clears the accumulated deficit.',
  run({ model }) {
    const days = new Date(Date.UTC(2032, model.tick + 1, 0)).getUTCDate();
    const effects: Effect[] = [];
    model.populationGroups.forEach((groups, cell) => {
      for (const group of groups) {
        const missed = clamp(1 - (group.grainEatenKgPerPerson ?? 0) / MONTHLY_STAPLE_KG);
        const change = missed < 1e-8 ? -(group.missedRationDays ?? 0) : days * missed;
        if (change) effects.push({ kind: 'population-state', cell, group: group.id, amount: group.count,
          change: { missedRationDays: change } });
      }
    });
    return effects;
  },
};

// [I] AGRARIAN-FAMINE1
export const hungryGroupDeathsRule: Rule = {
  id: 'population.famine-mortality', direction: 'people-to-people', phase: 'deprivation',
  description: 'Prolonged food deprivation kills members of the group that missed its meals.',
  run({ model, random }) {
    const effects: Effect[] = [];
    model.populationGroups.forEach((groups, cell) => {
      for (const group of groups) {
        const days = group.missedRationDays ?? 0;
        // A fictional reserve of thirty ration-days, followed by one month of progressively greater mortality.
        const risk = clamp((days - 30) / 30);
        if (risk <= 0) continue;
        const deaths = quantizeCohortFlow(group.count * risk, group.count, random(cell, `hunger:${group.id}`));
        if (deaths <= 0) continue;
        effects.push({ kind: 'population-delta', cause: 'death', foodDeprivation: true, cell, group: group.id, amount: deaths,
          evidence: deaths >= 0.1 ? { title: `Hunger costs lives in ${model.cells[cell].name}`,
            detail: `Group #${group.id} accumulated ${days.toFixed(1)} missed ration-days and lost ${deaths.toFixed(1)} residents.`,
            cells: [cell], reads: [{ cell, group: group.id, field: 'missedRationDays', label: 'Accumulated ration deficit in days' },
              { cell, group: group.id, field: 'grainEatenKgPerPerson', label: 'Grain eaten this month in kg/person' }] } : undefined });
      }
    });
    return effects;
  },
};

// [I] AGRARIAN-BIRTH1
export const farmFamilyBirthsRule: Rule = {
  id: 'families.have-children', direction: 'people-to-people', phase: 'families',
  description: 'Surviving, fed adults can have children. Newborns enter the family with no grain or money of their own.',
  run({ model, random }) {
    if (model.tick % 12) return [];
    const effects: Effect[] = [];
    model.populationGroups.forEach((groups, cell) => {
      for (const parent of groups) {
        if (parent.lifeStage !== 'adult' || parent.age >= 50 || (parent.missedRationDays ?? 0) > 0) continue;
        // Scenario assumption of three children per hundred eligible adults per year.
        const births = Math.floor(parent.count * 0.03 + random(cell, `birth:${parent.id}`));
        if (births === 0) continue;
        effects.push({ kind: 'population-delta', cell, archetype: parent.archetype, amount: births, cause: 'birth',
          state: { age: 0, lifeStage: 'child', occupation: null, employed: false, education: 0, income: 0,
            wealth: 0, usualReserves: 0, financialStrain: 0, health: parent.health, wellbeing: parent.wellbeing,
            approval: parent.approval, attitudes: { ...parent.attitudes } } });
      }
    });
    return effects;
  },
};
