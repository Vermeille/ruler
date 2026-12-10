import { isGrainCarrier } from './grain-accounts';
import type { DeepReadonly, Game, Model } from './types';
import { crowns, foodMassKg, kilograms, MAPXEL_AREA_KM2, personMonths, type Crowns, type PersonMonths, type Quantity } from './units';

export interface GrainRoute {
  a: number;
  b: number;
  /** Previous months' delivered kg, discounted by one sixth per idle month. */
  recentFreightKg: Quantity<'kg'>;
  /** Gross grain physically delivered on this link in the current month, either direction. */
  carriedKg: Quantity<'kg'>;
}

export const GRAIN_LINK_KM = Math.sqrt(MAPXEL_AREA_KM2);
/** A new footpath carries one 18 kg load per day in a nominal 30-day trading month. */
export const FOOTPATH_KG_PER_MONTH = kilograms(540);
/** One porter carries one 18 kg load a day for a 30-day trading month. */
export const KG_PER_CARRIER_MONTH = kilograms(540);
export const grainRouteKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
export const grainRouteCapacityKg = (route?: DeepReadonly<GrainRoute>) =>
  kilograms(FOOTPATH_KG_PER_MONTH + (route?.recentFreightKg ?? 0) / 10);

type Crossing = { from: number; to: number; carrierCell: number };

/** A completed sale takes capacity from its own path and carrying time from its own porters. */
export function grainTransportForMarket(model: DeepReadonly<Model>) {
  const carriedByPath = new Map<string, number>();
  const porterCapacity = model.populationGroups.map(groups => groups.reduce((kg, group) =>
    kg + (isGrainCarrier(group) ? group.count * KG_PER_CARRIER_MONTH : 0), 0));
  return {
    availableKg({ from, to, carrierCell }: Crossing): number {
      if (from === to) return Infinity;
      const key = grainRouteKey(from, to), path = model.grainRoutes?.[key];
      const open = grainRouteCapacityKg(path) - (path?.carriedKg ?? 0) - (carriedByPath.get(key) ?? 0);
      return Math.max(0, Math.min(open, porterCapacity[carrierCell] ?? 0));
    },
    deliver({ from, to, carrierCell }: Crossing, kg: number): void {
      if (from === to || kg <= 0) return;
      const key = grainRouteKey(from, to);
      carriedByPath.set(key, (carriedByPath.get(key) ?? 0) + kg);
      porterCapacity[carrierCell] -= kg;
    },
  };
}

/** Advance the physical record before trading. Deliveries today improve the path next month. */
// [I] AGRARIAN-GRAINPATH1
export function ageGrainRoutes(model: Model): void {
  if (model.society !== 'agrarian') return;
  const updated: Record<string, GrainRoute> = {};
  for (const [key, route] of Object.entries(model.grainRoutes ?? {})) {
    updated[key] = { a: route.a, b: route.b, recentFreightKg: kilograms(route.recentFreightKg * 5 / 6 + route.carriedKg), carriedKg: kilograms(0) };
  }
  model.grainRoutes = updated;
}

/** Record one cross-site sale once its grain and money have changed hands. */
// [I] AGRARIAN-GRAINPATH1
export function recordGrainShipment(game: Game, from: number, to: number, amount: PersonMonths, paid: Crowns, freightPaid: Crowns = crowns(0)): void {
  if (from === to || amount <= 0 || paid <= 0) return;
  const model = game.model;
  const agrarian = model.society === 'agrarian';
  game.foodShipments.push({ from, to, amount, ...(agrarian ? { paid, freightPaid } : {}) });
  model.cells[from].foodTraded = personMonths(model.cells[from].foodTraded - amount);
  model.cells[to].foodTraded = personMonths(model.cells[to].foodTraded + amount);
  if (!agrarian) return;
  const routes = model.grainRoutes ??= {};
  const key = grainRouteKey(from, to);
  const old = routes[key];
  routes[key] = { a: Math.min(from, to), b: Math.max(from, to), recentFreightKg: old?.recentFreightKg ?? kilograms(0),
    carriedKg: kilograms((old?.carriedKg ?? 0) + foodMassKg(amount)) };
}
