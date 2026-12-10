import { clamp } from './math';
import { delta, isLand, read } from './rules/helpers';
import { quantizeCohortFlow } from './population/resolution';
import type { DeepReadonly, Effect, Evidence, PopulationGroup, Rule } from './types';
import { crownsPerMonth, crownsPerPersonMonth, foodPrice, staplePricePerKg, MONTHLY_STAPLE_KG } from './units';

function earnings(groups: readonly DeepReadonly<PopulationGroup>[]) {
  let farmPeople = 0, carriers = 0, farmMoney = 0, carrierMoney = 0, margin = 0, farmerMeals = 0;
  for (const group of groups) {
    const proceeds = ((group.grainReceiptsPerPerson ?? 0) - (group.grainCostOfSalesPerPerson ?? 0)) * group.count;
    margin += proceeds;
    if (!group.employed || group.lifeStage !== 'adult') continue;
    if (group.occupation === 'agriculture') {
      farmPeople += group.count;
      farmMoney += proceeds - (group.grainMealsCostPerPerson ?? 0) * group.count;
      farmerMeals += (group.grainFromOwnStockKgPerPerson ?? 0) * group.count;
    }
    if (group.occupation === 'services') {
      carriers += group.count;
      carrierMoney += proceeds + (group.freightEarningsPerPerson ?? 0) * group.count;
    }
  }
  return { farmPeople, carriers, farmMoney, carrierMoney, margin, farmerMeals };
}

// [I] AGRARIAN-PRICE1
export const sellerPriceRule: Rule = {
  id: 'market.seller-quote', direction: 'people-to-people', phase: 'market',
  description: 'Each seller tries a small price change, continues when its realized margin improves and reverses when it falls. A seller with unsold grain tries a cheaper offer.',
  run({ model }) {
    const effects: Effect[] = [];
    for (const cell of model.cells.filter(isLand)) {
      let recorded = false;
      for (const group of model.populationGroups[cell.id]) {
        const sold = group.grainSoldKgPerPerson ?? 0;
        if (sold <= 0 && (group.grainStockKgPerPerson ?? 0) <= MONTHLY_STAPLE_KG) continue;
        const quote = group.grainAskPerKg || staplePricePerKg(cell.price);
        const previous = group.priorGrainAskPerKg || quote;
        const margin = (group.grainReceiptsPerPerson ?? 0) - (group.grainCostOfSalesPerPerson ?? 0);
        const lastTrial = Math.sign(quote - previous) || 1;
        const direction = sold <= 0 ? -1 : margin >= (group.priorGrainMarginPerPerson ?? 0) ? lastTrial : -lastTrial;
        // Five hundredths of a crown per 18 kg sack. Integer price steps keep identical offers together.
        const sack = clamp(Math.round(quote * MONTHLY_STAPLE_KG * 20 + direction) / 20, 0.4, 5);
        const change = { grainAskPerKg: sack / MONTHLY_STAPLE_KG - (group.grainAskPerKg ?? 0),
          priorGrainAskPerKg: quote - (group.priorGrainAskPerKg ?? 0),
          priorGrainMarginPerPerson: margin - (group.priorGrainMarginPerPerson ?? 0) };
        if (Object.values(change).every(value => value === 0)) continue;
        const evidence: Evidence | undefined = !recorded && (model.tick === 1 || model.tick % 6 === 0) ? {
          title: `A grain seller tests a price in ${cell.name}`,
          detail: `Group #${group.id} sold ${(sold * group.count).toFixed(1)} kg at ₡${quote.toFixed(3)}/kg. Each seller earned a margin of ₡${margin.toFixed(2)} and now asks ₡${(sack / MONTHLY_STAPLE_KG).toFixed(3)}/kg.`,
          cells: [cell.id], reads: [{ cell: cell.id, group: group.id, field: 'grainSoldKgPerPerson' as const, label: 'Grain sold in kg/person' },
            { cell: cell.id, group: group.id, field: 'grainReceiptsPerPerson' as const, label: 'Sale proceeds in crowns/person' },
            { cell: cell.id, group: group.id, field: 'grainCostOfSalesPerPerson' as const, label: 'Purchase cost of the grain sold' }],
        } : undefined;
        recorded ||= !!evidence;
        effects.push({ kind: 'population-state', cell: cell.id, group: group.id, amount: group.count, change, evidence });
      }
    }
    return effects;
  },
};

/** Publish the cheapest local offer for the next month. Every sale still uses its seller’s own quote. */
export const marketBoardRule: Rule = {
  id: 'market.post-offers', direction: 'people-to-mapxel', phase: 'projection',
  description: 'The market board shows the cheapest local offer from a seller holding grain.',
  run({ model }) {
    return model.cells.filter(isLand).flatMap(cell => {
      let lowest = Infinity;
      for (const group of model.populationGroups[cell.id]) {
        if ((group.grainStockKgPerPerson ?? 0) <= 0) continue;
        lowest = Math.min(lowest, (group.grainAskPerKg || staplePricePerKg(cell.price)) * MONTHLY_STAPLE_KG);
      }
      const next = Number.isFinite(lowest) ? lowest : cell.price;
      return [delta(cell, 'previousGrainQuote', foodPrice(cell.price - cell.previousGrainQuote)),
        delta(cell, 'price', foodPrice(next - cell.price))];
    });
  },
};

// [I] AGRARIAN-LIVELIHOOD1
export const workReturnsRule: Rule = {
  id: 'work.realized-returns', direction: 'people-to-mapxel', phase: 'market',
  description: 'A farming livelihood includes its own food and grain margin. Carriers earn freight and their realized resale margin.',
  run({ model }) {
    return model.cells.filter(isLand).flatMap(cell => {
      const m = earnings(model.populationGroups[cell.id]);
      const farm = m.farmPeople > 0 ? (m.farmMoney + m.farmerMeals * cell.price / MONTHLY_STAPLE_KG) / m.farmPeople : 0;
      const carrier = m.carriers > 0 ? m.carrierMoney / m.carriers : 0;
      return [delta(cell, 'grainSalesMargin', crownsPerMonth(m.margin - cell.grainSalesMargin)),
        delta(cell, 'farmReturnPerWorker', crownsPerPersonMonth(farm - cell.farmReturnPerWorker)),
        delta(cell, 'carrierReturnPerWorker', crownsPerPersonMonth(carrier - cell.carrierReturnPerWorker))];
    });
  },
};

// [I] AGRARIAN-OCCUPATIONS1
export const observableWorkRule: Rule = {
  id: 'work.choose-livelihood', direction: 'mapxel-to-people', phase: 'adaptation',
  description: 'New adults enter local work. Some workers switch when the other livelihood pays better in their town.',
  run({ model, random }) {
    const effects: Effect[] = [];
    for (const cell of model.cells.filter(isLand)) {
      const better = cell.farmReturnPerWorker >= cell.carrierReturnPerWorker ? 'agriculture' : 'services';
      for (const group of model.populationGroups[cell.id]) {
        if (group.lifeStage !== 'adult' || (group.employed && group.occupation === better)) continue;
        const newWorker = !group.employed || !group.occupation;
        const gain = Math.abs(cell.farmReturnPerWorker - cell.carrierReturnPerWorker);
        const bestReturn = Math.max(0.01, cell.farmReturnPerWorker, cell.carrierReturnPerWorker);
        const count = newWorker ? group.count : quantizeCohortFlow(0.04 * group.count * clamp(gain / bestReturn),
          group.count, random(cell.id, `work:${group.id}`));
        if (count <= 0) continue;
        effects.push({ kind: 'population-transition', cell: cell.id, group: group.id, amount: count,
          transition: { occupation: better, employed: true },
          evidence: count >= 1 && model.tick % 3 === 0 ? { title: `Residents take up ${better === 'agriculture' ? 'farming' : 'carrying grain'} in ${cell.name}`,
            detail: `Local farmers earned ₡${cell.farmReturnPerWorker.toFixed(2)} per worker including food kept to eat. Carriers earned ₡${cell.carrierReturnPerWorker.toFixed(2)} per worker in freight and resale margin.`,
            cells: [cell.id], reads: [read(cell, 'farmReturnPerWorker', 'Local farming return'), read(cell, 'carrierReturnPerWorker', 'Local carrying return')] } : undefined });
      }
    }
    return effects;
  },
};
