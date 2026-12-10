import { t } from '../i18n';
import { buildWatershed, elevationMetres, riverVolumesM3 } from '../sim/geography';
import { arableAreaHa } from '../sim/rules/farms';
import { grainRouteCapacityKg, GRAIN_LINK_KM } from '../sim/grain-routes';
import { cropWaterAvailability } from '../sim/rules/weather';
import { foodMassKg, MAPXEL_AREA_KM2, staplePricePerKg } from '../sim/units';
import { monthlyOverseasJobLeads, takeHomePay } from '../sim/population/border';
import { domesticMovementAt } from '../sim/population/selectors';
import type { Game, MutableField, PopulationGroup } from '../sim/types';

export interface TileReading {
  label: string;
  value: number;
  unit: string;
  digits: number;
  sources: string[];
  displayText?: () => string;
}

interface TileSection {
  title: string;
  readings: TileReading[];
  displayText?: () => string;
}

/** Translate the reading as displayed, while keeping source labels stable for navigation. */
export function tileReadingText(entry: TileReading | TileSection): string {
  return entry.displayText?.() ?? t('title' in entry ? entry.title : entry.label);
}

/** Everything here is observed after settlement. Reading a tile never advances the simulation. */
export function inspectTile(game: Game, id: number, domestic = domesticMovementAt(game.model, id)): TileSection[] {
  const { model } = game;
  const cell = model.cells[id];
  const groups = model.populationGroups[id];
  const adults = groups.filter(group => group.lifeStage === 'adult');
  const adultCount = adults.reduce((sum, group) => sum + group.count, 0);
  const mean = (field: 'income' | 'wealth' | 'usualReserves' | 'financialStrain') =>
    adultCount > 0 ? adults.reduce((sum, group) => sum + group.count * group[field], 0) / adultCount : 0;
  const mostStrained = adults.reduce<PopulationGroup | undefined>((worst, group) =>
    !worst || group.financialStrain > worst.financialStrain ? group : worst, undefined);
  const departures = model.departures.filter(record => record.cell === id);
  const basic = model.society === 'foundations';
  const drainage = buildWatershed(model);
  const river = riverVolumesM3(model.cells, drainage);
  let imported = 0, exported = 0;
  for (const shipment of game.foodShipments) {
    if (shipment.to === id) imported += foodMassKg(shipment.amount);
    if (shipment.from === id) exported += foodMassKg(shipment.amount);
  }
  function reading(label: string, value: number, unit: string, digits: number, field?: MutableField, group?: PopulationGroup): TileReading {
    const key = group ? `group:${group.id}:financialStrain` : field ? `${id}:${field}` : undefined;
    const sources = key && game.provenance[key];
    return { label, value, unit, digits, sources: !sources ? [] : Array.isArray(sources) ? sources : [sources] };
  }
  if (model.society === 'agrarian') {
    const soil = cropWaterAvailability(cell);
    const terrain = soil <= 0 ? 'Arid soil' : soil < 1 ? 'Dry soil' : 'Moist soil';
    const paths = Object.values(model.grainRoutes ?? {}).filter(route => route.a === id || route.b === id)
      .sort((a, b) => b.carriedKg - a.carriedKg || b.recentFreightKg - a.recentFreightKg);
    return [
      { title: 'Land & water', readings: [
        reading('Arable land', arableAreaHa(cell, model.society), 'ha', 1),
        reading('Air temperature', cell.airTemperatureC, '°C', 1, 'airTemperatureC'),
        reading('Precipitation', cell.precipitationMm, 'mm/month', 1, 'precipitationMm'),
        reading('Snow water equivalent', cell.snowpackMm, 'mm', 1, 'snowpackMm'),
        reading(terrain, cell.soilWaterMm, 'mm in the root zone', 1, 'soilWaterMm'),
        ...(drainage.drainageAreaKm2[id] >= 20 ? [reading('Water through this reach', river[id], 'm³/month', 0)] : []),
      ] },
      { title: 'Harvest & trade', readings: [
        reading('Grain harvested', foodMassKg(cell.foodMade), 'kg/month', 0, 'foodMade'),
        reading('Grain eaten', foodMassKg(cell.foodUsed), 'kg/month', 0, 'foodUsed'),
        reading('Grain delivered here', imported, 'kg/month', 1), reading('Grain shipped out', exported, 'kg/month', 1),
        reading('Local grain quote', staplePricePerKg(cell.price), '₡/kg', 4, 'price'),
        reading('Local grain sales margin', cell.grainSalesMargin, '₡/month', 2, 'grainSalesMargin'),
        reading('Farming return including own meals', cell.farmReturnPerWorker, '₡/worker/month', 2, 'farmReturnPerWorker'),
        reading('Carrying return including resale', cell.carrierReturnPerWorker, '₡/worker/month', 2, 'carrierReturnPerWorker'),
      ] },
      ...paths.map(route => {
        const destination = route.a === id ? route.b : route.a;
        return {
          title: `Track to tile ${destination} · ${GRAIN_LINK_KM} km`,
          displayText: () => t('Track to tile {1} · {2} km', destination, GRAIN_LINK_KM),
          readings: [
            reading('Grain carried this month', route.carriedKg, 'kg/month', 1),
            reading('Carrying capacity', grainRouteCapacityKg(route), 'kg/month', 1),
          ],
        };
      }),
    ];
  }
  return [
    ...(basic ? [{ title: 'Taxes & patrols', readings: [
      reading('Taxable wages', cell.taxablePayroll, '₡/month', 2, 'taxablePayroll'),
      reading('Income tax received', cell.incomeTaxCollected, '₡/month', 2, 'incomeTaxCollected'),
      reading('Business tax received', cell.businessTaxCollected, '₡/month', 2, 'businessTaxCollected'),
      reading('Police patrols paid for', cell.patrolHours, 'hours/month', 2, 'patrolHours'),
      reading('Attempted thefts', cell.theftAttempts, 'incidents/month', 0, 'theftAttempts'),
      reading('Thefts prevented', cell.theftsPrevented, 'incidents/month', 0, 'theftsPrevented'),
      reading('Completed thefts', cell.theftAttempts - cell.theftsPrevented, 'incidents/month', 0),
    ] }] : []),
    { title: 'Land & water', readings: [
      reading('Tile area', MAPXEL_AREA_KM2, 'km²', 0),
      reading('Elevation', elevationMetres(cell), 'm', 0),
      reading('Air temperature', cell.airTemperatureC, '°C', 1, 'airTemperatureC'),
      reading('Precipitation', cell.precipitationMm, 'mm/month', 1, 'precipitationMm'),
      reading('Snow water equivalent', cell.snowpackMm, 'mm', 1, 'snowpackMm'),
      reading('Root-zone water', cell.soilWaterMm, 'mm', 1, 'soilWaterMm'),
      reading('Evapotranspiration', cell.evaporationMm, 'mm/month', 1, 'evaporationMm'),
      reading('Surface runoff', cell.runoffMm, 'mm/month', 1, 'runoffMm'),
      reading('Upstream catchment', drainage.drainageAreaKm2[id], 'km²', 0),
      reading('Water through this reach', river[id], 'm³/month', 0),
    ] },
    { title: 'Harvest & trade', readings: [
      reading('Arable land', arableAreaHa(cell), 'ha', 1),
      reading('Employed farmers', groups.reduce((sum, g) =>
        sum + (g.lifeStage === 'adult' && g.employed && g.occupation === 'agriculture' ? g.count : 0), 0), 'people', 1),
      reading('Grain harvested', foodMassKg(cell.foodMade), 'kg/month', 0, 'foodMade'),
      reading('Grain eaten', foodMassKg(cell.foodUsed), 'kg/month', 0, 'foodUsed'),
      reading('Grain in store', foodMassKg(cell.food), 'kg', 0, 'food'),
      reading('Grain delivered here', imported, 'kg/month', 0),
      reading('Grain shipped out', exported, 'kg/month', 0),
      reading('Posted grain price', staplePricePerKg(cell.price), '₡/kg', 3, 'price'),
      reading('Uncapped scarcity price', staplePricePerKg(cell.scarcityPrice), '₡/kg', 3, 'scarcityPrice'),
      ...(basic ? [] : [reading('Industrial materials', cell.materials, 't', 1, 'materials')]),
    ] },
    { title: 'Work & migration', readings: [
      reading('Pooled private cash', cell.cash, '₡', 0, 'cash'),
      reading('Gross output', cell.output, '₡/month', 0, 'output'),
      ...(model.domesticMovesKnown === false ? [] : [
      reading('Domestic arrivals', domestic.arrived, 'people/month', 2),
      reading('Domestic departures', domestic.left, 'people/month', 2),
      reading('Cash arriving with residents', domestic.received, '₡/month', 2),
      reading('Cash leaving with residents', domestic.sent, '₡/month', 2),
      ]),
      ...(basic ? [] : [
      reading('Expected overseas job leads at current conditions', groups.reduce((sum, group) => sum + monthlyOverseasJobLeads(model, group), 0), 'leads/month', 2),
      reading('Overseas departures', departures.reduce((sum, d) => sum + d.count, 0), 'people/month', 1),
      reading('Savings available on overseas departure', departures.reduce((sum, d) => sum + d.count * d.savingsPerPerson, 0), '₡/month', 2),
      ]),
    ] },
    ...(adultCount ? [{ title: 'Household experience', readings: [
      reading(basic ? 'Gross earnings for the coming month' : 'Gross earnings', mean('income'), '₡/adult/month', 2),
      ...(basic ? [] : [reading('Take-home earnings', takeHomePay(mean('income'), model.policy.incomeTax), '₡/adult/month', 2)]),
      reading('Current savings', mean('wealth'), '₡/adult', 2),
      reading('Accustomed savings', mean('usualReserves'), '₡/adult', 2),
      reading('Mean perceived reserve loss', 100 * mean('financialStrain'), '%', 1),
      ...(mostStrained ? [{
        ...reading(`Most strained adult group · #${mostStrained.id}`, 100 * mostStrained.financialStrain,
          '%', 1, undefined, mostStrained),
        displayText: () => t('Most strained adult group · #{1}', mostStrained.id),
      }] : []),
    ] }] : []),
  ];
}
