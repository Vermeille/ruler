import type { DeepReadonly, Model, PopulationGroup } from './types';
import { crowns, foodFromKg, foodMassKg, kilograms } from './units';

type Resident = DeepReadonly<PopulationGroup>;
export const isCultivator = (group: Resident) =>
  group.lifeStage === 'adult' && group.employed && group.occupation === 'agriculture';
export const isGrainCarrier = (group: Resident) =>
  group.lifeStage === 'adult' && group.employed && group.occupation === 'services';

/** Flows close at the end of each month. Grain stocks, inventory cost and wallets carry forward. */
export const monthlyGrainFields = [
  'grainEatenKgPerPerson', 'grainFromOwnStockKgPerPerson', 'grainSoldKgPerPerson', 'grainReceiptsPerPerson', 'grainSpendingPerPerson',
  'grainCostOfSalesPerPerson', 'grainMealsCostPerPerson', 'freightEarningsPerPerson',
] as const;

export function resetGrainMonth(model: Model): void {
  for (const groups of model.populationGroups) {
    for (const group of groups) {
      for (const field of monthlyGrainFields) group[field] = 0;
    }
  }
}

/** The map shows the very same grain and cash held by households, plus local unclaimed estates. */
export function localGrainAccounts(model: DeepReadonly<Model>, cell: number) {
  const estate = model.unclaimedEstates?.[cell];
  let grain = Number(estate?.grainKg ?? 0);
  let money = Number(estate?.cash ?? 0);
  for (const group of model.populationGroups[cell]) {
    grain += (group.grainStockKgPerPerson ?? 0) * group.count;
    money += group.wealth * group.count;
  }
  return { grainKg: kilograms(grain), cash: crowns(money) };
}

export function projectGrainAccounts(model: Model, cells: Iterable<number>): void {
  for (const cellId of cells) {
    const accounts = localGrainAccounts(model, cellId);
    model.cells[cellId].food = foodFromKg(accounts.grainKg);
    model.cells[cellId].cash = accounts.cash;
  }
}

export function openGrainAccounts(model: Model): void {
  for (const cell of model.cells) {
    const groups = model.populationGroups[cell.id];
    if (!groups.length) continue;
    const farmers = groups.filter(isCultivator);
    const carriers = groups.filter(isGrainCarrier);
    const owners = farmers.length ? farmers : carriers.length ? carriers : groups;
    const count = owners.reduce((sum, group) => sum + group.count, 0);
    const stockPerOwner = count > 0 ? foodMassKg(cell.food) / count : 0;
    for (const group of groups) {
      group.grainStockKgPerPerson = 0;
      group.grainInventoryCostPerPerson = 0;
    }
    for (const group of owners) group.grainStockKgPerPerson = stockPerOwner;
  }
  resetGrainMonth(model);
  projectGrainAccounts(model, model.cells.map(cell => cell.id));
}
