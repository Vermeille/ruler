import { clamp } from '../math';
import type { Archetype, DeepReadonly, Model, StepCache } from '../types';
import { crownsPerPerson, crownsPerPersonMonth, outputPerPerson, people, relativeFoodPrice, type CrownsPerMonth, type CrownsPerPersonMonth, type FoodPrice } from '../units';

const FULL_FOOD_BUFFER = crownsPerPerson(35);
const ACCESSIBLE_SAVINGS = crownsPerPerson(30);
const REFERENCE_MONTHLY_BUDGET = crownsPerPersonMonth(6);
const CULTURE_SUPPORT_SCALE = crownsPerPersonMonth(1);
const HOUSING_CAPACITY = people(20_000);

export function foodAccess(foodSecurity: number, basketPrice: FoodPrice, reserves: number): number {
  const buffer = clamp(reserves / FULL_FOOD_BUFFER);
  const shortageFromPrice = Math.max(0, relativeFoodPrice(basketPrice) - 1) * (1 - buffer) * 0.12;
  return clamp(foodSecurity + buffer * 0.08 - shortageFromPrice);
}

export function takeHomePay(gross: number, incomeTax: number) {
  return crownsPerPersonMonth(gross * (1 - incomeTax));
}

export function purchasingPower(netPay: CrownsPerPersonMonth, reserves: number, basketPrice: FoodPrice): number {
  const monthlyDraw = Math.min(reserves, ACCESSIBLE_SAVINGS) * 0.08;
  return clamp((netPay + monthlyDraw) / (REFERENCE_MONTHLY_BUDGET * relativeFoodPrice(basketPrice)));
}

export function housingAccess(residents: number): number {
  return clamp(1 - residents / HOUSING_CAPACITY);
}

export function cultureAccess(model: DeepReadonly<Model>): number {
  const delivered = model.policy.spending.culture * model.budget.funding;
  return clamp(0.5 + delivered / CULTURE_SUPPORT_SCALE);
}

export function localPopulation(model: DeepReadonly<Model>, cell: number, cache?: DeepReadonly<StepCache>): number {
  return cache?.peopleByCell[cell].population
    ?? model.populationGroups[cell].reduce((total, group) => total + group.count, 0);
}

export function localEarnings(output: CrownsPerMonth, residents: number, education: number) {
  return crownsPerPersonMonth(outputPerPerson(output, people(residents)) * (0.8 + education * 0.3));
}

type Needs = Archetype['needs'];
// Archetype needs are immutable, so the scale is shared by all residents of the same archetype.
const normalizedNeeds = new WeakMap<Needs, Readonly<Needs>>();
export function needWeights(needs: Needs): Readonly<Needs> {
  const cached = normalizedNeeds.get(needs);
  if (cached) return cached;
  const total = Object.values(needs).reduce((sum, value) => sum + value, 0);
  const weights = { ...needs };
  for (const key of Object.keys(weights) as (keyof Needs)[]) weights[key] /= total;
  normalizedNeeds.set(needs, Object.freeze(weights));
  return weights;
}
