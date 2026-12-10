import { resolveStepCache } from '../step-cache';
import type { Biome, Mapxel, Model, Rule } from '../types';
import { elevationMetres } from '../geography';
import { MAPXEL_AREA_KM2, foodFromKg, foodMassKg, hectares, kilograms, personMonths } from '../units';
import { delta, isLand, read } from './helpers';
import { cropWaterAvailability } from './weather';
import { isCultivator } from '../grain-accounts';

// Scenario assumptions for a mixed staple crop harvested throughout the year.
// Terrain allocates a share of the 400 ha mapxel to potentially cultivable land.
const TILLABLE_FRACTION: Record<Biome, number> = { water: 0, plain: 0.86, forest: 0.36, hill: 0.45, city: 0.22 };
const HECTARES_PER_WORKER = 0.5;

type FieldSite = Pick<Mapxel, 'biome' | 'fertility' | 'elevation'>;
export function arableAreaHa(cell: FieldSite, society?: Model['society']) {
  // On the agrarian island's rocky uplands only small terraces can be planted.
  const terraces = society === 'agrarian' && cell.biome === 'hill' && elevationMetres(cell) >= 1_000;
  const potentiallyTillable = terraces ? 0.045 : TILLABLE_FRACTION[cell.biome];
  return hectares(MAPXEL_AREA_KM2 * 100 * potentiallyTillable * cell.fertility);
}

export function tendedAreaHa(cell: FieldSite, workers: number, society?: Model['society']) {
  return hectares(Math.min(arableAreaHa(cell, society), HECTARES_PER_WORKER * workers));
}

// [I] ECONOMY-FARM1
// [I] ECONOMY-FARMLAND1
export const productionRule: Rule = {
  id: 'economy.production', direction: 'people-to-mapxel', phase: 'production',
  description: 'Farm workers harvest staple grain from the hectares they can tend this month.',
  run({ model, cache }) {
    const workforce = resolveStepCache(model, cache).peopleByCell;
    return model.cells.filter(isLand).flatMap(cell => {
      const local = workforce[cell.id];
      const farmers = local.occupationCounts.agriculture;
      const area = tendedAreaHa(cell, farmers, model.society);
      const kgPerHaYear = 2100 + 1400 * cell.fertility;
      const attendance = farmers > 0 ? local.laborCapacity.agriculture / farmers : 0;
      const harvestKg = kilograms(area * kgPerHaYear / 12 * attendance * cropWaterAvailability(cell)
        * (1 - 0.18 * cell.pollution) * (1 - 0.6 * cell.waterStress));
      const food = foodFromKg(harvestKg);
      const shortage = food < local.population ? {
        title: `${cell.name}: local harvest falls short of monthly needs`,
        detail: `${farmers.toFixed(1)} farm workers tended ${area.toFixed(1)} ha and harvested ${harvestKg.toFixed(0)} kg of staple grain. The root zone held ${cell.soilWaterMm.toFixed(1)} mm of water.`,
        cells: [cell.id],
        reads: [read(cell, 'pollution', 'Pollution pressure'), read(cell, 'soilWaterMm', 'Root-zone water (mm)'),
          read(cell, 'waterStress', 'Local water stress')],
        parents: model.populationGroups[cell.id].flatMap(group => [
          `group:${group.id}:occupation`, `group:${group.id}:employed`, `group:${group.id}:health`,
        ]),
      } : undefined;
      const month = delta(cell, 'foodMade', personMonths(food - cell.foodMade), shortage);
      if (model.society === 'agrarian') return [month];
      return [delta(cell, 'food', food, shortage), month];
    });
  },
};

// [I] AGRARIAN-OWNERSHIP1
/** The harvest is weighed in production. Each active cultivator takes a share home. */
export const storeFarmHarvestRule: Rule = {
  id: 'farms.store-harvest', phase: 'valuation', direction: 'mapxel-to-people',
  description: 'Cultivators store their shares of the weighed harvest in their own granaries.',
  run({ model }) {
    return model.cells.flatMap(cell => {
      const farmers = model.populationGroups[cell.id].filter(isCultivator);
      const count = farmers.reduce((sum, group) => sum + group.count, 0);
      if (count <= 0 || cell.foodMade <= 0) return [];
      const kgPerFarmer = foodMassKg(cell.foodMade) / count;
      return farmers.map(group => ({ kind: 'population-state' as const, cell: cell.id, group: group.id,
        amount: group.count, change: { grainStockKgPerPerson: kgPerFarmer } }));
    });
  },
};
