import { MUTABLE_FIELDS, validMapxelFieldValue } from '../map-fields';
import { localGrainAccounts } from '../grain-accounts';
import { foodMassKg } from '../units';
import { grainRouteCapacityKg, grainRouteKey } from '../grain-routes';
import {
  ARCHETYPE_COUNT,
  ARCHETYPE_MODEL_VERSION,
} from '../population/archetypes';
import {
  POPULATION_STATE_FIELD_NAMES,
  POPULATION_TRANSITION_FIELDS,
  readPopulationStateField,
  validPopulationStateValue,
} from '../population/fields';
import { SECTORS, type DeepReadonly, type Model, type PopulationTransitionField } from '../types';

/** Validate model invariants at engine and persistence boundaries. */
export function assertModel(model: DeepReadonly<Model>): void {
  if (model.unclaimedEstates !== undefined) {
    if (model.society !== 'agrarian' || !model.unclaimedEstates || typeof model.unclaimedEstates !== 'object' || Array.isArray(model.unclaimedEstates)) {
      throw new Error('Invalid unclaimed estates.');
    }
    for (const [site, estate] of Object.entries(model.unclaimedEstates)) {
      const cell = model.cells[Number(site)];
      if (!cell || String(cell.id) !== site || cell.biome === 'water' || !estate
        || ![estate.cash, estate.grainKg, estate.grainCost].every(value => Number.isFinite(value) && value >= 0)) {
        throw new Error('Invalid unclaimed estate.');
      }
    }
  }
  if (model.grainRoutes !== undefined) {
    if (model.society !== 'agrarian' || !model.grainRoutes || typeof model.grainRoutes !== 'object' || Array.isArray(model.grainRoutes)) {
      throw new Error('Invalid grain route register.');
    }
    for (const [key, route] of Object.entries(model.grainRoutes)) {
      if (!route || !Number.isInteger(route.a) || !Number.isInteger(route.b) || route.a >= route.b
        || !model.neighbors[route.a]?.includes(route.b) || key !== grainRouteKey(route.a, route.b)
        || !Number.isFinite(route.recentFreightKg) || route.recentFreightKg < 0
        || !Number.isFinite(route.carriedKg) || route.carriedKg < 0 || route.carriedKg > grainRouteCapacityKg(route) + 1e-6) {
        throw new Error('Invalid grain path or freight record.');
      }
    }
  }
  if (model.patrolReportKnown !== undefined && typeof model.patrolReportKnown !== 'boolean') throw new Error('Invalid patrol report.');
  const market = model.foreignMarket;
  if (!market || !Number.isInteger(market.port) || !model.cells[market.port]
    || model.cells[market.port].biome === 'water'
    || ![market.netPay, market.fare, market.monthlyOfferChance, model.diaspora].every(value => Number.isFinite(value) && value >= 0)
    || market.monthlyOfferChance > 1 || !Array.isArray(model.departures)) throw new Error('Invalid foreign labor market.');
  let crossed = 0;
  for (const move of model.departures) {
    if (!move || !Number.isInteger(move.cell) || !model.cells[move.cell] || model.cells[move.cell].biome === 'water'
      || !Number.isInteger(move.group) || move.group < 1 || move.group >= model.nextPopulationGroupId
      || !Number.isInteger(move.archetype) || move.archetype < 0 || move.archetype >= ARCHETYPE_COUNT
      || !Number.isFinite(move.count) || move.count <= 0 || !Number.isFinite(move.savingsPerPerson) || move.savingsPerPerson < 0) {
      throw new Error('Invalid overseas crossing.');
    }
    crossed += move.count;
  }
  if (crossed > model.diaspora + 1e-6) throw new Error('Overseas crossings exceed the external population account.');
  if (!Array.isArray(model.domesticMoves)
    || (model.domesticMovesKnown !== undefined && typeof model.domesticMovesKnown !== 'boolean')
    || (model.domesticMovesKnown === false && (model.tick === 0 || model.domesticMoves.length > 0))) {
    throw new Error('Invalid domestic move journal.');
  }
  for (const move of model.domesticMoves) {
    if (!move || !Number.isInteger(move.from) || !Number.isInteger(move.to) || move.from === move.to
      || !model.cells[move.from] || model.cells[move.from].biome === 'water'
      || !model.cells[move.to] || model.cells[move.to].biome === 'water'
      || !Number.isSafeInteger(move.group) || move.group < 1 || move.group >= model.nextPopulationGroupId
      || !Number.isFinite(move.count) || move.count <= 0 || !Number.isFinite(move.cashPerPerson) || move.cashPerPerson < 0
      || !Number.isFinite(move.count * move.cashPerPerson) || !Number.isFinite(move.cashPaid)
      || move.cashPaid < 0 || move.cashPaid > move.count * move.cashPerPerson) {
      throw new Error('Invalid domestic move receipt.');
    }
  }
  if (model.archetypeModelVersion !== ARCHETYPE_MODEL_VERSION
    || !Number.isSafeInteger(model.nextPopulationGroupId)
    || model.nextPopulationGroupId < 1
    || model.populationGroups.length !== model.cells.length) {
    throw new Error('Invalid population model.');
  }

  const groupIds = new Set<number>();
  for (const cell of model.cells) {
    const groups = model.populationGroups[cell.id];
    if (!Array.isArray(groups) || (cell.biome === 'water' && groups.length > 0)) {
      throw new Error(`Invalid population groups in mapxel ${cell.id}.`);
    }

    let total = 0;
    for (const group of groups) {
      if (!group.attitudes
        || !Number.isSafeInteger(group.id)
        || group.id < 1
        || group.id >= model.nextPopulationGroupId
        || groupIds.has(group.id)
        || !Number.isInteger(group.archetype)
        || group.archetype < 0
        || group.archetype >= ARCHETYPE_COUNT
        || !Number.isFinite(group.count)
        || group.count < -1e-9) {
        throw new Error(`Invalid population group ${group.id}.`);
      }

      for (const field of POPULATION_STATE_FIELD_NAMES) {
        if (!validPopulationStateValue(field, readPopulationStateField(group, field), 1e-9)) {
          throw new Error(`Invalid population group ${group.id}.`);
        }
      }

      for (const [field, spec] of Object.entries(POPULATION_TRANSITION_FIELDS)) {
        const transitionField = field as PopulationTransitionField;
        if (!spec.valid(group[transitionField])) {
          throw new Error(`Invalid population group ${group.id}.`);
        }
      }

      groupIds.add(group.id);
      total += group.count;
    }

    if (Math.abs(total - cell.population) > Math.max(1e-6, cell.population * 1e-9)) {
      throw new Error(`Population group count differs from mapxel ${cell.id}.`);
    }
    if (model.society === 'agrarian') {
      const { cash, grainKg } = localGrainAccounts(model, cell.id);
      if (Math.abs(cell.cash - cash) > Math.max(1e-7, cash * 1e-12)
        || Math.abs(foodMassKg(cell.food) - grainKg) > Math.max(1e-7, grainKg * 1e-12)) {
        throw new Error(`Households' grain or cash differs from the total in mapxel ${cell.id}.`);
      }
    }
  }

  const publicAccounts = [model.treasury, model.debt, model.externalCash];
  if (!publicAccounts.every(value => Number.isFinite(value) && value >= -1e-5)) {
    throw new Error('Invalid public accounts.');
  }

  for (const cell of model.cells) {
    for (const field of MUTABLE_FIELDS) {
      const value = cell[field];
      if (!validMapxelFieldValue(field, value, 1e-6)) {
        throw new Error(`Invalid ${field} in mapxel ${cell.id}: ${value}`);
      }
    }
    if (!Number.isSafeInteger(cell.theftAttempts) || !Number.isSafeInteger(cell.theftsPrevented)
      || cell.theftsPrevented > cell.theftAttempts
      || (model.patrolReportKnown === false && (cell.patrolHours !== 0 || cell.theftAttempts !== 0))) {
      throw new Error('Invalid monthly patrol or theft report.');
    }

    if (cell.biome !== 'water') {
      const sectorTotal = SECTORS.reduce((sum, sector) => sum + cell[sector], 0);
      if (Math.abs(sectorTotal - 1) > 1e-6) {
        throw new Error(`Sector shares must sum to one: ${cell.id}`);
      }
    }

    if (cell.children + cell.seniors > 1) {
      throw new Error('Invalid demographics.');
    }

    if (model.policy.laws.foodPriceControls && cell.price > 1 + 1e-6) {
      throw new Error('Posted food price exceeds the administered ceiling.');
    }
  }
}
