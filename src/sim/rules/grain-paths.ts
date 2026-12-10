import { isGrainCarrier } from '../grain-accounts';
import { carrierSavings, grainMarketEffects, householdGrainDemand, lowestGrainAsk, offeredGrain, type GrainOrder } from '../grain-market';
import { grainRouteCapacityKg, grainRouteKey, GRAIN_LINK_KM } from '../grain-routes';
import type { Rule } from '../types';
import { crownsPerKg, foodMassKg, foodPrice, kilograms, MONTHLY_STAPLE_KG, staplePricePerKg } from '../units';
import { delta, isLand } from './helpers';

/** Fictional carrying charge for transporting a kilogram across one neighboring 2 km link. */
export const LINK_FREIGHT_PER_KG = crownsPerKg(0.005 * GRAIN_LINK_KM);

// [I] AGRARIAN-GRAINRELAY1
export const grainNoticesRule: Rule = {
  id: 'trade.grain-notices', direction: 'mapxel-to-mapxel', phase: 'market',
  description: 'A market posts its solvent grain demand. Carriers relay three quarters of an adjacent notice if they can finance the cargo.',
  run({ model }) {
    return model.cells.filter(isLand).map(cell => {
      const local = foodMassKg(householdGrainDemand(model, cell, cell.price));
      const offered = foodMassKg(offeredGrain(model, cell));
      const adjacent = model.neighbors[cell.id].reduce((highest, id) => Math.max(highest, model.cells[id].grainRequestKg), 0);
      const financed = carrierSavings(model, cell) / (staplePricePerKg(cell.price) + LINK_FREIGHT_PER_KG);
      const announcement = Math.max(0, local - offered, Math.min(adjacent * 0.75 - offered, financed));
      return delta(cell, 'grainRequestKg', kilograms(announcement - cell.grainRequestKg));
    });
  },
};

// [I] AGRARIAN-GRAINRELAY1
export const grainPathsRule: Rule = {
  id: 'trade.grain-paths', direction: 'people-to-people', phase: 'trade',
  description: 'Households and carriers buy grain across one neighboring link. Traders can offer their purchased cargo for resale next month.',
  run({ model }) {
    const orders: GrainOrder[] = [];
    const porters = model.populationGroups.map(groups => groups.reduce((sum, group) => sum + (isGrainCarrier(group) ? group.count : 0), 0));
    const supply = model.cells.map(cell => foodMassKg(offeredGrain(model, cell)));
    const localBids = model.cells.map(cell => foodMassKg(householdGrainDemand(model, cell, foodPrice(cell.price + LINK_FREIGHT_PER_KG * MONTHLY_STAPLE_KG))));
    for (const seller of model.cells) {
      if (supply[seller.id] <= 0) continue;
      const price = lowestGrainAsk(model, seller);
      const deliveryPrice = foodPrice((price + LINK_FREIGHT_PER_KG) * MONTHLY_STAPLE_KG);
      for (const id of model.neighbors[seller.id]) {
        const buyer = model.cells[id], key = grainRouteKey(id, seller.id), path = model.grainRoutes?.[key];
        const capacity = Math.max(0, grainRouteCapacityKg(path) - (path?.carriedKg ?? 0));
        if (capacity === 0) continue;
        const meal = foodMassKg(householdGrainDemand(model, buyer, deliveryPrice));
        const bidsBeyond = model.neighbors[id].reduce((largest, other) => other === seller.id ? largest
          : Math.max(largest, localBids[other], model.cells[other].grainRequestKg), 0);
        const resale = supply[seller.id] > supply[id] ? Math.min(Math.max(0, bidsBeyond - supply[id]),
          carrierSavings(model, buyer) / (price + LINK_FREIGHT_PER_KG)) : 0;
        for (const purpose of ['meal', 'resale'] as const) {
          const carrierCell = purpose === 'resale' || porters[seller.id] === 0 ? id : seller.id;
          if (porters[carrierCell] <= 0) continue;
          const amountKg = kilograms(Math.min(capacity, supply[seller.id], purpose === 'meal' ? meal : resale));
          if (amountKg <= 0) continue;
          orders.push({ from: seller.id, to: id, amountKg, pricePerKg: price, freightPerKg: LINK_FREIGHT_PER_KG,
            purpose, carrierCell, useSellerQuotes: true, recentFreightKg: path?.recentFreightKg });
        }
      }
    }
    return grainMarketEffects(model, orders);
  },
};
