import { recordCause } from './causality/provenance';
import type { Action, Game, Model, StepCache } from './types';
import { foodFromKg, foodMassKg, kilograms, MAPXEL_AREA_KM2, millimetres, MONTHLY_STAPLE_KG, people, type People, type Quantity } from './units';

export type MandateKind = 'agrarian' | 'foundations' | 'sandbox' | 'lean-season';

/** Fixed catchment and market road identified on the opening map. */
export interface HarvestDistrict {
  id: 'lean-season';
  town: number;
  cells: number[];
  marketRoad: number[];
}

export interface HarvestMonth {
  population: People;
  storedKg: Quantity<'kg'>;
  harvestedKg: Quantity<'kg'>;
  requiredKg: Quantity<'kg'>;
  eatenKg: Quantity<'kg'>;
  importedKg: Quantity<'kg'>;
  /** Lowest fraction of the ration actually eaten in a town this month. */
  leastFed: { cell: number; fraction: number } | null;
}

// Scenario opening inventory. One quarter of an 18 kg resident-month staple ration.
export const OPENING_GRAIN_KG_PER_PERSON = MONTHLY_STAPLE_KG / 4;
export const OPENING_SOIL_WATER_MM = millimetres(5);
// Half of the existing drought-stress range. Ordinary recovery operates from month one.
const OPENING_CROP_STRESS = 0.5;

/** The market town and farms within two road segments (4 km) share the failed harvest. */
export function harvestDistrict(model: Model): HarvestDistrict {
  const town = model.cells.reduce((largest, cell) => cell.population > largest.population ? cell : largest);
  const firstRing = model.neighbors[town.id];
  const cells = [...new Set([town.id, ...firstRing, ...firstRing.flatMap(id => model.neighbors[id])])].sort((a, b) => a - b);
  const inside = new Set(cells);
  let marketRoad = [town.id];
  let bestGrainPerResident = -1;
  for (const first of firstRing) for (const second of model.neighbors[first]) for (const supplier of model.neighbors[second]) {
    if (inside.has(supplier)) continue;
    const place = model.cells[supplier];
    const grainPerResident = foodMassKg(place.food) / place.population;
    if (grainPerResident > bestGrainPerResident) {
      bestGrainPerResident = grainPerResident;
      marketRoad = [town.id, first, second, supplier];
    }
  }
  return { id: 'lean-season', town: town.id, cells, marketRoad };
}

/** The opening shock affects the old harvest, stored water and the crop still in the ground. */
export function openLeanSeason(model: Model): HarvestDistrict {
  const district = harvestDistrict(model);
  for (const id of district.cells) {
    const cell = model.cells[id];
    cell.food = foodFromKg(kilograms(cell.population * OPENING_GRAIN_KG_PER_PERSON));
    cell.soilWaterMm = millimetres(Math.min(OPENING_SOIL_WATER_MM, cell.soilWaterMm));
    cell.precipitationMm = millimetres(0);
    cell.snowpackMm = millimetres(0);
    cell.runoffMm = millimetres(0);
    cell.waterStress = OPENING_CROP_STRESS;
  }
  return district;
}

export function recordOpeningInventory(game: Game, district: HarvestDistrict): void {
  const town = game.model.cells[district.town].name;
  const stock = game.history[0].harvest!.storedKg;
  const title = `The granaries around ${town}`;
  const detail = `Last season’s crop failed around ${town}. The opening survey found ${Math.round(stock).toLocaleString('en-US')} kg of grain across ${district.cells.length * MAPXEL_AREA_KM2} km², or ${OPENING_GRAIN_KG_PER_PERSON} kg per resident. A full month’s ration is ${MONTHLY_STAPLE_KG} kg. January brought no precipitation. The root zone holds at most ${OPENING_SOIL_WATER_MM} mm of water, there is no snowpack and the standing crop still shows drought damage.`;
  const openingFields = ['food', 'soilWaterMm', 'snowpackMm', 'precipitationMm', 'runoffMm', 'waterStress'] as const;
  const cause = recordCause(game, game.model, 'opening.grain-inventory', {
    title, detail, cells: district.cells, reads: district.cells.flatMap(cell => openingFields.map(field => ({ cell, field, label: `Opening ${field}` }))),
  }, stock);
  for (const cell of district.cells) for (const field of openingFields) game.provenance[`${cell}:${field}`] = cause;
  game.articles[0] = { ...game.articles[0], headline: title, body: detail, cell: district.town,
    voice: 'The Commonwealth Ledger · Grain correspondent', causeIds: [cause], tone: 'bad' };
}

/** Observe realized flows. The food requirement uses the same step-start residents as consumption. */
export function measureHarvest(game: Pick<Game, 'model' | 'foodShipments'>, scenario: HarvestDistrict, startingPeople?: StepCache): HarvestMonth {
  const { model } = game;
  let population = 0, stock = 0, harvest = 0, required = 0, eaten = 0, imported = 0;
  let leastFed: HarvestMonth['leastFed'] = null;
  const inside = new Set(scenario.cells);
  for (const id of scenario.cells) {
    const place = model.cells[id];
    population += place.population;
    stock += foodMassKg(place.food);
    harvest += foodMassKg(place.foodMade);
    const need = (startingPeople?.peopleByCell[id].population ?? 0) * MONTHLY_STAPLE_KG;
    const consumed = foodMassKg(place.foodUsed);
    required += need;
    eaten += consumed;
    if (need > 0) {
      const fraction = Math.min(1, consumed / need);
      if (!leastFed || fraction < leastFed.fraction) leastFed = { cell: id, fraction };
    }
  }
  for (const shipment of game.foodShipments) {
    if (!inside.has(shipment.from) && inside.has(shipment.to)) imported += foodMassKg(shipment.amount);
  }
  return { population: people(population), storedKg: kilograms(stock), harvestedKg: kilograms(harvest),
    requiredKg: kilograms(required), eatenKg: kilograms(eaten), importedKg: kilograms(imported), leastFed };
}

export function harvestPolicy(model: Model, district: HarvestDistrict, choice: 'road' | 'grant'): Action {
  if (choice === 'grant') return { type: 'subsidy', sector: 'agriculture', amount: 1.5, scope: { kind: 'cells', ids: [...district.cells] } };
  // An ordinary transport project costing six crowns per resident along the chosen road.
  const residents = district.marketRoad.reduce((sum, id) => sum + model.cells[id].population, 0);
  return { type: 'invest', project: 'transport', amount: Math.max(1, Math.round(6 * residents)),
    scope: { kind: 'cells', ids: [...district.marketRoad] } };
}
