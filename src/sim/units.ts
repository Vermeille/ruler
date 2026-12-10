declare const quantityBrand: unique symbol;

/**
 * Compile-time tag for values with physical/economic meaning. Quantities are still
 * plain numbers at runtime, so saves and arithmetic stay cheap; constructors make
 * literals and boundary conversions explicit in code and tests.
 */
export type Quantity<Unit extends string> = number & {
  readonly [quantityBrand]: Unit;
};
export type QuantityUnit<Value> = Value extends Quantity<infer Unit> ? Unit : never;

/** Runtime labels for the compile-time quantity brands and normalized values. */
export type UnitTag =
  | 'index' | 'share' | 'people' | 'person-months-food' | 't'
  | 'crowns' | 'crowns/person' | 'crowns/person/month' | 'crowns/month'
  | 'crowns/person-month-food' | 'crowns/t' | 'years' | 'months'
  | 'mm' | '°C' | 'm³' | 'km²' | 'm' | 'kg' | 'kg/person' | 'ha' | 'crowns/kg' | 'patrol-hours' | 'incidents' | 'crowns/patrol-hour';

export const UNIT_DISPLAY_NAMES = {
  index: 'index (0–1)',
  share: 'share (0–1)',
  people: 'people',
  'person-months-food': '18 kg monthly staple baskets',
  't': 'tonnes of industrial materials',
  crowns: 'crowns',
  'crowns/person': 'crowns/person',
  'crowns/person/month': 'crowns/person/month',
  'crowns/month': 'crowns/month',
  'crowns/person-month-food': 'crowns/person-month of food',
  'crowns/t': 'crowns/t of industrial materials',
  years: 'years',
  months: 'months',
  mm: 'mm of water',
  '°C': '°C',
  'm³': 'm³ of water',
  'km²': 'km²',
  m: 'm above sea level',
  kg: 'kg of staple grain equivalent',
  'kg/person': 'kg of staple grain per person',
  ha: 'hectares',
  'crowns/kg': 'crowns/kg of staple grain equivalent',
  'patrol-hours': 'officer-hours on patrol this month',
  incidents: 'incidents this month',
  'crowns/patrol-hour': 'crowns per officer-hour on patrol',
} as const satisfies Record<UnitTag, string>;

export type People = Quantity<'people'>;
export type PatrolHours = Quantity<'patrol-hours'>;
export type Incidents = Quantity<'incidents'>;
export type PersonMonths = Quantity<'person-months-food'>;
export type MaterialUnits = Quantity<'t'>;
export type Crowns = Quantity<'crowns'>;
export type CrownsPerPerson = Quantity<'crowns/person'>;
export type CrownsPerPersonMonth = Quantity<'crowns/person/month'>;
export type CrownsPerMonth = Quantity<'crowns/month'>;
export type FoodPrice = Quantity<'crowns/person-month-food'>;
export type MaterialPrice = Quantity<'crowns/t'>;
export type Share = Quantity<'share'>;
export type Index = Quantity<'index'>;
export type Years = Quantity<'years'>;
export type Months = Quantity<'months'>;
export type WaterDepth = Quantity<'mm'>;
export type Celsius = Quantity<'°C'>;
export type CubicMetres = Quantity<'m³'>;

/** Unit expected when writing a mapxel field through the rule helper API. */
export type MapxelQuantity<Field extends string> =
  Field extends 'grainSalesMargin' ? CrownsPerMonth
    : Field extends 'farmReturnPerWorker' | 'carrierReturnPerWorker' ? CrownsPerPersonMonth
    : Field extends 'previousGrainQuote' ? FoodPrice
    : Field extends 'grainRequestKg' ? Quantity<'kg'>
    : Field extends 'patrolHours' ? PatrolHours
    : Field extends 'theftAttempts' | 'theftsPrevented' ? Incidents
    : Field extends 'taxablePayroll' | 'incomeTaxCollected' | 'businessTaxCollected' ? Crowns
    : Field extends 'precipitationMm' | 'snowpackMm' | 'soilWaterMm' | 'evaporationMm' | 'runoffMm' ? WaterDepth
    : Field extends 'airTemperatureC' ? Celsius
    : Field extends 'population' | 'starvationDeaths' ? People
    : Field extends 'cash' ? Crowns
      : Field extends 'food' | 'foodMade' | 'foodUsed' | 'foodTraded' ? PersonMonths
        : Field extends 'materials' ? MaterialUnits
          : Field extends 'price' | 'scarcityPrice' ? FoodPrice
            : Field extends 'output' ? CrownsPerMonth
              : number;

/** Unit expected for an authoritative population-state field. */
export type PopulationQuantity<Field extends string> =
  Field extends 'grainAskPerKg' | 'priorGrainAskPerKg' ? Quantity<'crowns/kg'>
    : Field extends 'priorGrainMarginPerPerson' | 'grainMealsCostPerPerson' ? CrownsPerPerson
    : Field extends 'age' ? Years
    : Field extends 'income' ? CrownsPerPersonMonth
      : Field extends 'grainStockKgPerPerson' | 'grainSoldKgPerPerson' | 'grainEatenKgPerPerson' | 'grainFromOwnStockKgPerPerson' ? Quantity<'kg/person'>
      : Field extends 'wealth' | 'usualReserves' | 'grainInventoryCostPerPerson' | 'grainReceiptsPerPerson' | 'grainSpendingPerPerson' | 'grainCostOfSalesPerPerson' | 'freightEarningsPerPerson' ? CrownsPerPerson
        : number;

function asQuantity<Unit extends string>(value: number, name: Unit): Quantity<Unit> {
  if (!Number.isFinite(value)) throw new Error(`Invalid ${name}: ${value}`);
  return value as Quantity<Unit>;
}

export const people = (value: number): People => asQuantity(value, 'people');
export const patrolHours = (value: number): PatrolHours => asQuantity(value, 'patrol-hours');
export const incidents = (value: number): Incidents => asQuantity(value, 'incidents');
export const crownsPerPatrolHour = (value: number) => asQuantity(value, 'crowns/patrol-hour');
export const millimetres = (value: number): WaterDepth => asQuantity(value, 'mm');
export const celsius = (value: number): Celsius => asQuantity(value, '°C');
export const cubicMetres = (value: number): CubicMetres => asQuantity(value, 'm³');
export const metres = (value: number) => asQuantity(value, 'm');
export const kilograms = (value: number) => asQuantity(value, 'kg');
export const kilogramsPerPerson = (value: number) => asQuantity(value, 'kg/person');
export const crownsPerKg = (value: number) => asQuantity(value, 'crowns/kg');
export const hectares = (value: number) => asQuantity(value, 'ha');
export const squareKilometres = (value: number) => asQuantity(value, 'km²');
export const MAPXEL_AREA_KM2 = squareKilometres(4);
export function waterVolumeOnMapxel(depth: WaterDepth): CubicMetres {
  return cubicMetres(depth * MAPXEL_AREA_KM2 * 1_000);
}
export const runoffVolume = waterVolumeOnMapxel;
export const personMonths = (value: number): PersonMonths => asQuantity(value, 'person-months-food');
/** Fictional household staple basket of 18 kg dry-grain equivalent per resident-month. */
export const MONTHLY_STAPLE_KG = kilograms(18);
export const foodMassKg = (stock: PersonMonths) => kilograms(stock * MONTHLY_STAPLE_KG);
export const foodFromKg = (mass: Quantity<'kg'>) => personMonths(mass / MONTHLY_STAPLE_KG);
export const staplePricePerKg = (price: FoodPrice) => asQuantity(price / MONTHLY_STAPLE_KG, 'crowns/kg');
export const materialUnits = (value: number): MaterialUnits => asQuantity(value, 't');
export const crowns = (value: number): Crowns => asQuantity(value, 'crowns');
export const crownsPerPerson = (value: number): CrownsPerPerson => asQuantity(value, 'crowns/person');
export const crownsPerPersonMonth = (value: number): CrownsPerPersonMonth => asQuantity(value, 'crowns/person/month');
export const crownsPerMonth = (value: number): CrownsPerMonth => asQuantity(value, 'crowns/month');
export const foodPrice = (value: number): FoodPrice => asQuantity(value, 'crowns/person-month-food');
export const materialPrice = (value: number): MaterialPrice => asQuantity(value, 'crowns/t');
export const share = (value: number): Share => asQuantity(value, 'share');
export const index = (value: number): Index => asQuantity(value, 'index');
export const years = (value: number): Years => asQuantity(value, 'years');
export const months = (value: number): Months => asQuantity(value, 'months');

/** Reference price used wherever behavior needs a dimensionless food-price ratio. */
export const REFERENCE_FOOD_PRICE = foodPrice(1);

/** One simulation step is exactly one month. */
export const STEP_DURATION = months(1);

/** Each resident requires one person-month of food per monthly step. */
export function monthlyFoodNeed(population: People): PersonMonths {
  return personMonths(population);
}

/** Realized food coverage, capped at 100%. */
export function foodCoverage(available: PersonMonths, need: PersonMonths): Share {
  return share(need > 0 ? Math.min(1, available / need) : 1);
}

/** Convert monthly monetary output into one step's cash amount. */
export function oneMonthOf(rate: CrownsPerMonth): Crowns {
  return crowns(rate * STEP_DURATION);
}

/** Monthly monetary output per resident. */
export function outputPerPerson(output: CrownsPerMonth, population: People): CrownsPerPersonMonth {
  return crownsPerPersonMonth(output / Math.max(population, 1e-12));
}

/** Food price normalized to the reference price, for dimensionless behavioral formulas. */
export function relativeFoodPrice(price: FoodPrice): number {
  return price / REFERENCE_FOOD_PRICE;
}

export function foodTradeCost(amount: PersonMonths, price: FoodPrice): Crowns {
  return crowns(amount * price);
}

export function materialTradeCost(amount: MaterialUnits, price: MaterialPrice): Crowns {
  return crowns(amount * price);
}
