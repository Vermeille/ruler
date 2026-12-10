import { elevationMetres } from '../geography';
import { randomAt } from '../math';
import type { DeepReadonly, Effect, Evidence, Mapxel, Rule, WaterDestination, WaterSource } from '../types';
import { celsius, millimetres, type Celsius, type WaterDepth } from '../units';
import { delta, isLand, read } from './helpers';

type WeatherSite = Pick<Mapxel, 'biome' | 'elevation' | 'region'>;
// Temperate maritime scenario assumptions. Tick 0 is January, tick 6 is July.
const ROOT_CAPACITY_MM = millimetres(125);
const READILY_AVAILABLE_WATER_MM = millimetres(40);
const MELT_MM_PER_DEGREE_MONTH = 35;
const EVAPORATION_MM_PER_DEGREE_MONTH = 3;
const summer = (month: number) => -Math.cos(month * Math.PI / 6);
const meltWater = (snow: number, air: Celsius) => Math.min(snow, Math.max(0, air) * MELT_MM_PER_DEGREE_MONTH);
const evaporatedWater = (soil: number, air: Celsius) => Math.min(soil, Math.max(0, air + 2) * EVAPORATION_MM_PER_DEGREE_MONTH);
const excessWater = (soil: number) => Math.max(0, soil - ROOT_CAPACITY_MM);

function waterTransfer(cell: DeepReadonly<Mapxel>, from: WaterSource, to: WaterDestination, amount: WaterDepth, evidence?: Evidence): Effect {
  return { kind: 'water-transfer', cell: cell.id, from, to, amount, evidence };
}

function temperature(seed: string, month: number, site: WeatherSite): Celsius {
  const weatherSystemC = 6 * (randomAt(seed, month, 'air-mass') - 0.5);
  return celsius(13 + 9 * summer(month) + weatherSystemC - 0.0065 * elevationMetres(site));
}

function precipitation(seed: string, month: number, site: WeatherSite): WaterDepth {
  const oceanFront = randomAt(seed, month, 'ocean-front');
  const regionalShower = randomAt(seed, month, site.region, 'rain-band');
  const seasonalMm = 72 - 15 * summer(month);
  return millimetres(seasonalMm * (0.25 + 1.15 * oceanFront + 0.35 * regionalShower));
}

export function initialWater(seed: string, month: number, site: WeatherSite) {
  const water = {
    airTemperatureC: celsius(0),
    precipitationMm: millimetres(0),
    soilWaterMm: millimetres(0),
    snowpackMm: millimetres(0),
    runoffMm: millimetres(0),
    evaporationMm: millimetres(0),
  };
  if (site.biome === 'water') return water;
  // Give each site one antecedent year of the same weather as the running game.
  water.soilWaterMm = ROOT_CAPACITY_MM;
  for (let tick = month - 11; tick <= month; tick++) {
    const air = temperature(seed, tick, site);
    const input = precipitation(seed, tick, site);
    const snow = water.snowpackMm + (air < 0 ? input : 0);
    const melt = meltWater(snow, air);
    const soil = water.soilWaterMm + (air >= 0 ? input : 0) + melt;
    const loss = evaporatedWater(soil, air);
    const runoff = excessWater(soil - loss);
    water.airTemperatureC = air;
    water.precipitationMm = input;
    water.snowpackMm = millimetres(snow - melt);
    water.soilWaterMm = millimetres(soil - loss - runoff);
    water.evaporationMm = millimetres(loss);
    water.runoffMm = millimetres(runoff);
  }
  return water;
}

export const airTemperatureRule: Rule = {
  id: 'weather.air-temperature', direction: 'mapxel-to-mapxel', phase: 'weather',
  description: 'A seasonal maritime air mass cools with altitude.',
  run: ({ model }) => model.cells.filter(isLand).map(cell =>
    delta(cell, 'airTemperatureC', celsius(temperature(model.seed, model.tick, cell) - cell.airTemperatureC))),
};

export const precipitationRule: Rule = {
  id: 'weather.precipitation', direction: 'mapxel-to-mapxel', phase: 'weather',
  description: 'Ocean fronts bring seasonal precipitation with regional variation, measured in mm/month.',
  run: ({ model }) => model.cells.filter(isLand).map(cell =>
    delta(cell, 'precipitationMm', millimetres(precipitation(model.seed, model.tick, cell) - cell.precipitationMm))),
};

export const snowfallRule: Rule = {
  id: 'water.snowfall', direction: 'mapxel-to-mapxel', phase: 'precipitation',
  description: 'Below freezing, precipitation accumulates as snow water equivalent.',
  run: ({ model }) => model.cells.filter(cell => isLand(cell) && cell.airTemperatureC < 0)
    .map(cell => waterTransfer(cell, 'precipitationMm', 'snowpackMm', cell.precipitationMm)),
};

export const rainfallRule: Rule = {
  id: 'water.rainfall', direction: 'mapxel-to-mapxel', phase: 'precipitation',
  description: 'At or above freezing, precipitation enters the soil as liquid water.',
  run: ({ model }) => model.cells.filter(cell => isLand(cell) && cell.airTemperatureC >= 0)
    .map(cell => waterTransfer(cell, 'precipitationMm', 'soilWaterMm', cell.precipitationMm)),
};

export const snowmeltRule: Rule = {
  id: 'water.snowmelt', direction: 'mapxel-to-mapxel', phase: 'snowmelt',
  description: 'Warm air melts stored snow into the soil, limited by available snow.',
  run: ({ model }) => model.cells.filter(cell => cell.snowpackMm > 0 && cell.airTemperatureC > 0)
    .map(cell => waterTransfer(cell, 'snowpackMm', 'soilWaterMm',
      millimetres(meltWater(cell.snowpackMm, cell.airTemperatureC)))),
};

export const evaporationRule: Rule = {
  id: 'water.evapotranspiration', direction: 'mapxel-to-mapxel', phase: 'evaporation',
  description: 'Vegetation and evaporation return soil water to the air, limited by available moisture.',
  run: ({ model }) => model.cells.filter(isLand).map(cell => {
    const loss = evaporatedWater(cell.soilWaterMm, cell.airTemperatureC);
    const dryCrossing = cell.soilWaterMm >= READILY_AVAILABLE_WATER_MM
      && cell.soilWaterMm - loss < READILY_AVAILABLE_WATER_MM;
    return waterTransfer(cell, 'soilWaterMm', 'evaporationMm', millimetres(loss), dryCrossing ? {
      title: `High evaporative demand in ${cell.name}`,
      detail: `At ${cell.airTemperatureC.toFixed(1)} °C, evapotranspiration requested ${loss.toFixed(1)} mm from a root zone holding ${cell.soilWaterMm.toFixed(1)} mm.`,
      cells: [cell.id],
      reads: [read(cell, 'precipitationMm', 'Monthly precipitation (mm)'), read(cell, 'airTemperatureC', 'Air (°C)'), read(cell, 'soilWaterMm', 'Water before evaporation (mm)')],
    } : undefined);
  }),
};

export const runoffRule: Rule = {
  id: 'water.surface-runoff', direction: 'mapxel-to-mapxel', phase: 'runoff',
  description: 'Water exceeding the root zone capacity leaves the soil as catchment runoff.',
  run: ({ model }) => model.cells.filter(isLand)
    .map(cell => waterTransfer(cell, 'soilWaterMm', 'runoffMm', millimetres(excessWater(cell.soilWaterMm)))),
};

export function cropWaterAvailability(cell: DeepReadonly<Mapxel>): number {
  return Math.min(1, cell.soilWaterMm / READILY_AVAILABLE_WATER_MM);
}

export const weatherRules = [airTemperatureRule, precipitationRule, rainfallRule, snowfallRule, snowmeltRule, evaporationRule, runoffRule] as const;
