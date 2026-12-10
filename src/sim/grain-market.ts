import { isGrainCarrier } from './grain-accounts';
import { grainTransportForMarket } from './grain-routes';
import { delta } from './rules/helpers';
import { cohortResponse } from './population/response';
import type { DeepReadonly, Effect, Mapxel, Model, PopulationGroup, Rule } from './types';
import { MONTHLY_STAPLE_KG, crowns, crownsPerKg, foodCoverage, foodFromKg, foodMassKg, kilograms, personMonths,
  staplePricePerKg, type FoodPrice, type Quantity } from './units';

type Resident = DeepReadonly<PopulationGroup>;
type Place = DeepReadonly<Mapxel>;
type State = DeepReadonly<Model>;
type Posting = Extract<Effect, { kind: 'population-state' }>;
type Entries = Posting['change'];
// The scale weighs down to one microgram. Floating-point dust cannot buy a meal or open a trade path.
const BALANCE_RESOLUTION_KG = kilograms(1e-9);
const rationLeft = (g: Resident) => Math.max(0, MONTHLY_STAPLE_KG - (g.grainEatenKgPerPerson ?? 0));
const stock = (g: Resident) => g.grainStockKgPerPerson ?? 0;
const measuredKg = (amount: number) => amount > BALANCE_RESOLUTION_KG ? amount : 0;
const surplus = (g: Resident) => measuredKg((stock(g) - rationLeft(g)) * g.count);
const missing = (g: Resident) => measuredKg((rationLeft(g) - stock(g)) * g.count);
const inventoryCostPerKg = (g: Resident) => stock(g) > 0 ? (g.grainInventoryCostPerPerson ?? 0) / stock(g) : 0;

/** A posting is per person. Sale, food and freight quantities are weighted once by headcount in the map. */
function posting(cell: number, group: Resident, change: Entries): Posting {
  return { kind: 'population-state', cell, group: group.id, amount: group.count, change };
}

export function offeredGrain(model: State, cell: Place) {
  return foodFromKg(kilograms(model.populationGroups[cell.id].reduce((sum, group) => sum + surplus(group), 0)));
}

function quotedPrice(group: Resident, cell: Place) {
  return group.grainAskPerKg !== undefined && group.grainAskPerKg > 0
    ? crownsPerKg(group.grainAskPerKg) : staplePricePerKg(cell.price);
}

export function lowestGrainAsk(model: State, cell: Place) {
  let cheapest = Infinity;
  for (const group of model.populationGroups[cell.id]) {
    if (surplus(group) > 0) cheapest = Math.min(cheapest, quotedPrice(group, cell));
  }
  return Number.isFinite(cheapest) ? crownsPerKg(cheapest) : staplePricePerKg(cell.price);
}

export function householdGrainDemand(model: State, cell: Place, price: FoodPrice) {
  const cost = staplePricePerKg(price);
  return foodFromKg(kilograms(model.populationGroups[cell.id].reduce((sum, group) =>
    sum + Math.min(missing(group), group.wealth * group.count / cost), 0)));
}

export function carrierSavings(model: State, cell: Place) {
  return crowns(model.populationGroups[cell.id].reduce((sum, g) => sum + (isGrainCarrier(g) ? g.wealth * g.count : 0), 0));
}

export interface GrainOrder {
  from: number;
  to: number;
  amountKg: Quantity<'kg'>;
  pricePerKg: Quantity<'crowns/kg'>;
  freightPerKg: Quantity<'crowns/kg'>;
  carrierCell: number;
  purpose: 'meal' | 'resale';
  /** Market orders sweep individual asks. A signed contract instead has one agreed price. */
  useSellerQuotes?: boolean;
  /** Previous paid cargo on the path, used to choose between equally priced offers. */
  recentFreightKg?: Quantity<'kg'>;
}

type OpeningBalance = { group: Resident; cash: number; offeredKg: number; neededKg: number };
function openingBalances(model: State) {
  return model.populationGroups.map(groups => groups.map(group => ({
    group, cash: group.wealth * group.count, offeredKg: surplus(group), neededKg: missing(group),
  })));
}

/** Settle an order using only the stock and wallets still available from the beginning of this phase. */
function fillOrder(model: State, balances: OpeningBalance[][], order: GrainOrder, sellers: OpeningBalance[],
  price: Quantity<'crowns/kg'>, orderKg: number, effects: Effect[]): number {
  const remote = order.from !== order.to;
  if (!(orderKg > 0 && price > 0 && order.freightPerKg >= 0)
    || ![orderKg, price, order.freightPerKg].every(Number.isFinite)) return 0;
  if (remote && (!model.neighbors[order.from]?.includes(order.to)
    || (order.carrierCell !== order.to && order.carrierCell !== order.from))) return 0;
  const carriers = remote ? balances[order.carrierCell].filter(a => isGrainCarrier(a.group)) : [];
  const carrierCount = carriers.reduce((sum, a) => sum + a.group.count, 0);
  if (remote && carrierCount <= 0) return 0;
  const availableKg = sellers.reduce((sum, a) => sum + a.offeredKg, 0);
  if (availableKg <= BALANCE_RESOLUTION_KG) return 0;

  const buyers = [];
  let orderedKg = 0;
  for (const account of balances[order.to]) {
    if (order.purpose === 'resale' && !isGrainCarrier(account.group)) continue;
    // A carrier handling their own parcel cannot earn an invoice paid to themselves.
    const selfShare = remote && order.carrierCell === order.to && isGrainCarrier(account.group)
      ? account.group.count / carrierCount : 0;
    const freightRate = remote ? order.freightPerKg * (1 - selfShare) : 0;
    const unitCost = price + freightRate;
    const affordable = account.cash / unitCost;
    const wanted = order.purpose === 'meal' ? Math.min(account.neededKg, affordable) : affordable;
    if (wanted <= BALANCE_RESOLUTION_KG) continue;
    buyers.push({ account, wanted, freightRate, selfShare });
    orderedKg += wanted;
  }
  const filled = Math.min(orderKg, availableKg, orderedKg);
  if (filled <= BALANCE_RESOLUTION_KG) return 0;

  for (const seller of sellers) {
    if (seller.offeredKg <= 0) continue;
    const sold = filled * seller.offeredKg / availableKg;
    const perPerson = sold / seller.group.count;
    const bookCost = perPerson * inventoryCostPerKg(seller.group);
    const receipts = perPerson * price;
    seller.offeredKg = Math.max(0, seller.offeredKg - sold);
    effects.push(posting(order.from, seller.group, {
      grainStockKgPerPerson: -perPerson, grainInventoryCostPerPerson: -bookCost,
      grainCostOfSalesPerPerson: bookCost, grainSoldKgPerPerson: perPerson,
      grainReceiptsPerPerson: receipts, wealth: receipts,
    }));
  }
  let grossFreight = 0;
  const selfHaul = new Map<number, number>();
  for (const buyer of buyers) {
    const { account, wanted, freightRate, selfShare } = buyer;
    const bought = filled * wanted / orderedKg;
    const perPerson = bought / account.group.count;
    const freight = bought * freightRate;
    const bill = bought * price + freight;
    const spent = bill / account.group.count;
    const change: Entries = { wealth: -spent, grainSpendingPerPerson: spent };
    account.cash = Math.max(0, account.cash - bill);
    if (order.purpose === 'meal') {
      change.grainEatenKgPerPerson = perPerson;
      account.neededKg = Math.max(0, account.neededKg - bought);
    } else {
      change.grainStockKgPerPerson = perPerson;
      change.grainInventoryCostPerPerson = spent;
    }
    const receipt = posting(order.to, account.group, change);
    if (remote) {
      receipt.grainDelivery = { from: order.from, to: order.to, amount: foodFromKg(kilograms(bought)),
        paid: crowns(bill), freightPaid: crowns(freight) };
      grossFreight += bought * order.freightPerKg;
      if (selfShare > 0) selfHaul.set(account.group.id, bought * order.freightPerKg * selfShare);
    }
    effects.push(receipt);
  }
  for (const { group } of carriers) {
    const pay = grossFreight * group.count / carrierCount - (selfHaul.get(group.id) ?? 0);
    if (pay <= 0) continue;
    const perPerson = pay / group.count;
    effects.push(posting(order.carrierCell, group, { wealth: perPerson, freightEarningsPerPerson: perPerson }));
  }
  return filled;
}

/** Meals have priority over new resale stock. An arriving parcel or payment can be used next phase. */
export function grainMarketEffects(model: State, orders: readonly GrainOrder[]): Effect[] {
  const effects: Effect[] = [];
  const balances = openingBalances(model);
  const offers = balances.map((owners, cell) => {
    const tiers = new Map<Quantity<'crowns/kg'>, OpeningBalance[]>();
    for (const owner of owners) {
      if (owner.offeredKg <= 0) continue;
      const ask = quotedPrice(owner.group, model.cells[cell]);
      const tier = tiers.get(ask);
      if (tier) tier.push(owner);
      else tiers.set(ask, [owner]);
    }
    return tiers;
  });
  const remaining = orders.map(order => Number(order.amountKg));
  const transport = grainTransportForMarket(model);
  const book = orders.flatMap((order, index) => {
    const tiers = order.useSellerQuotes ? offers[order.from] : new Map([[order.pricePerKg, balances[order.from]]]);
    return [...tiers].map(([price, sellers]) => ({ order, index, price, sellers }));
  });
  book.sort((a, b) => Number(a.order.purpose === 'resale') - Number(b.order.purpose === 'resale')
    || (a.price + a.order.freightPerKg) - (b.price + b.order.freightPerKg)
    || (b.order.recentFreightKg ?? 0) - (a.order.recentFreightKg ?? 0)
    || a.order.from - b.order.from || a.order.to - b.order.to);
  for (const { order, index, price, sellers } of book) {
    const available = Math.min(remaining[index], transport.availableKg(order));
    const sold = fillOrder(model, balances, order, sellers, price, available, effects);
    transport.deliver(order, sold);
    remaining[index] -= sold;
  }
  return effects;
}

// [I] AGRARIAN-OWNMEALS1
export const ownGrainMealsRule: Rule = {
  id: 'households.eat-owned-grain', phase: 'localGrain', direction: 'people-to-people',
  description: 'Residents eat up to one 18 kg ration from grain they already own.',
  run({ model }) {
    return model.populationGroups.flatMap((groups, cell) => groups.flatMap(group => {
      const eaten = Math.min(rationLeft(group), stock(group));
      if (eaten <= 0) return [];
      const cost = eaten * inventoryCostPerKg(group);
      return [posting(cell, group, { grainStockKgPerPerson: -eaten, grainEatenKgPerPerson: eaten, grainFromOwnStockKgPerPerson: eaten,
        grainInventoryCostPerPerson: -cost, grainMealsCostPerPerson: cost })];
    }));
  },
};

// [I] AGRARIAN-MARKET1
export const localGrainMarketRule: Rule = {
  id: 'markets.local-grain', phase: 'localGrain', direction: 'people-to-people',
  description: 'Local households buy the grain they still need from neighbours with a surplus.',
  run({ model }) {
    const orders = model.cells.filter(cell => cell.biome !== 'water').map(cell => ({
      from: cell.id, to: cell.id, carrierCell: cell.id, pricePerKg: staplePricePerKg(cell.price),
      freightPerKg: crownsPerKg(0), amountKg: foodMassKg(offeredGrain(model, cell)), purpose: 'meal' as const,
      useSellerQuotes: true,
    }));
    return grainMarketEffects(model, orders);
  },
};

export const grainMealReportRule: Rule = {
  id: 'households.report-rations', phase: 'consumption', direction: 'people-to-mapxel',
  description: 'Weigh the grain that residents actually ate and report the fraction of this month’s rations covered.',
  run({ model }) {
    return model.cells.filter(cell => cell.biome !== 'water').flatMap(cell => {
      const groups = model.populationGroups[cell.id];
      const population = groups.reduce((sum, g) => sum + g.count, 0);
      const eaten = foodFromKg(kilograms(groups.reduce((sum, g) => sum + (g.grainEatenKgPerPerson ?? 0) * g.count, 0)));
      return [delta(cell, 'foodUsed', personMonths(eaten - cell.foodUsed)),
        delta(cell, 'foodSecurity', foodCoverage(eaten, personMonths(population)) - cell.foodSecurity)];
    });
  },
};

export const grainMealWellbeingRule = cohortResponse('wellbeing.monthly-ration', 'people-to-people', 'experience',
  'Wellbeing moves one tenth of the way toward the share of the resident’s own 18 kg ration eaten.',
  'wellbeing', group => 0.1 * ((group.grainEatenKgPerPerson ?? 0) / MONTHLY_STAPLE_KG - group.wellbeing));

type Family = { adults: Resident[]; dependants: Resident[] };

/** A household is represented by its same-place, same-archetype adults and dependants. */
function familiesAt(groups: readonly Resident[]): Iterable<Family> {
  const families = new Map<number, Family>();
  for (const group of groups) {
    let family = families.get(group.archetype);
    if (!family) { family = { adults: [], dependants: [] }; families.set(group.archetype, family); }
    if (group.lifeStage === 'adult') family.adults.push(group);
    else if (missing(group) > 0) family.dependants.push(group);
  }
  return families.values();
}

// [I] AGRARIAN-FAMILY1
export const familyProvisionsRule: Rule = {
  id: 'households.share-grain', phase: 'familyProvisions', direction: 'people-to-people',
  description: 'Adults keep their own ration and share surplus grain with their children and elders.',
  run({ model }) {
    const effects: Effect[] = [];
    model.populationGroups.forEach((groups, cell) => {
      for (const { adults, dependants } of familiesAt(groups)) {
        const available = adults.reduce((sum, g) => sum + surplus(g), 0);
        const needed = dependants.reduce((sum, g) => sum + missing(g), 0);
        const sharedKg = Math.min(available, needed);
        if (sharedKg <= 0) continue;
        let cost = 0;
        for (const adult of adults) {
          const giftKg = sharedKg * surplus(adult) / available;
          if (!giftKg) continue;
          const bookCost = giftKg * inventoryCostPerKg(adult);
          cost += bookCost;
          effects.push(posting(cell, adult, { grainStockKgPerPerson: -giftKg / adult.count,
            grainInventoryCostPerPerson: -bookCost / adult.count }));
        }
        for (const child of dependants) {
          const share = missing(child) / needed;
          effects.push(posting(cell, child, { grainStockKgPerPerson: sharedKg * share / child.count,
            grainInventoryCostPerPerson: cost * share / child.count }));
        }
      }
    });
    return effects;
  },
};

// [I] AGRARIAN-FAMILY1
export const familyFoodMoneyRule: Rule = {
  id: 'households.food-allowance', phase: 'familyAllowance', direction: 'people-to-people',
  description: 'Adults with money to spare cover the remaining food bills of their children and elders.',
  run({ model }) {
    const effects: Effect[] = [];
    model.populationGroups.forEach((groups, cell) => {
      const price = staplePricePerKg(model.cells[cell].price);
      const balanceAfterFood = (g: Resident) => g.wealth * g.count - missing(g) * price;
      for (const { adults, dependants } of familiesAt(groups)) {
        const pool = adults.reduce((sum, g) => sum + Math.max(0, balanceAfterFood(g)), 0);
        const need = dependants.reduce((sum, g) => sum + Math.max(0, -balanceAfterFood(g)), 0);
        const allowance = Math.min(pool, need);
        if (allowance <= 0) continue;
        for (const adult of adults) {
          const pledge = Math.max(0, balanceAfterFood(adult));
          if (pledge) effects.push(posting(cell, adult, { wealth: -allowance * pledge / pool / adult.count }));
        }
        for (const child of dependants) {
          const shortfall = Math.max(0, -balanceAfterFood(child));
          if (shortfall) effects.push(posting(cell, child, { wealth: allowance * shortfall / need / child.count }));
        }
      }
    });
    return effects;
  },
};

export { openGrainAccounts, projectGrainAccounts } from './grain-accounts';
