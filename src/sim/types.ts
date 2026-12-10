import { MUTABLE_FIELDS, type WaterDestination, type WaterSource } from './map-fields';
import type { HarvestDistrict, HarvestMonth } from './harvest-mandate';
import type { GrainRoute } from './grain-routes';
import type {
  Crowns,
  CrownsPerMonth,
  CrownsPerPersonMonth,
  CrownsPerPerson,
  Celsius,
  FoodPrice,
  MapxelQuantity,
  MaterialPrice,
  MaterialUnits,
  People,
  Incidents,
  PatrolHours,
  PersonMonths,
  QuantityUnit,
  Quantity,
  UnitTag,
  WaterDepth,
} from './units';
export { MUTABLE_FIELDS };
export type { WaterDestination, WaterSource };

export const SECTORS = [
  'agriculture',
  'manufacturing',
  'services',
  'sports',
] as const;
export type Sector = typeof SECTORS[number];

export const SERVICES = [
  'health',
  'education',
  'police',
  'infrastructure',
  'welfare',
  'culture',
  'environment',
] as const;
export type Service = typeof SERVICES[number];

export const LAWS = [
  'cleanAir',
  'freeMovement',
  'publicAssembly',
  'foodPriceControls',
] as const;
export type Law = typeof LAWS[number];

export type Biome = 'water' | 'plain' | 'forest' | 'hill' | 'city';

export type ArchetypeId = number;
export type PopulationGroupId = number;

export interface Archetype {
  id: ArchetypeId;
  traits: {
    adaptability: number;
    mobility: number;
    riskTolerance: number;
    communityAttachment: number;
    familyOrientation: number;
    entrepreneurialism: number;
  };
  needs: {
    income: number;
    employment: number;
    food: number;
    health: number;
    safety: number;
    housing: number;
    education: number;
    environment: number;
    culture: number;
  };
  values: {
    materialism: number;
    environmentalism: number;
    civicLiberty: number;
    traditionalism: number;
    individualism: number;
    solidarity: number;
  };
  affinities: Record<Sector, number> & { education: number };
}

export type LifeStage = 'child' | 'adult' | 'senior';

/**
 * Authoritative human state. Population-state write helpers use units.ts for
 * dimensional fields; normalized education/health/wellbeing/approval remain [0,1].
 */
export interface PopulationGroup {
  id: PopulationGroupId;
  archetype: ArchetypeId;
  count: number;
  age: number;
  lifeStage: LifeStage;
  education: number;
  occupation: Sector | null;
  employed: boolean;
  income: number;
  wealth: number;
  /** Private grain stock in kg/person and its outstanding purchase cost in crowns/person. */
  grainStockKgPerPerson?: number;
  grainInventoryCostPerPerson?: number;
  /** This seller's current and previous asking prices in crowns/kg and last month's realized grain margin in crowns/person. */
  grainAskPerKg?: number;
  priorGrainAskPerKg?: number;
  priorGrainMarginPerPerson?: number;
  /** Days of a full 18 kg monthly ration missed since the last fully fed month. */
  missedRationDays?: number;
  /** Observed monthly amounts per resident, retained through splits and ownership changes. */
  grainEatenKgPerPerson?: number;
  grainFromOwnStockKgPerPerson?: number;
  grainMealsCostPerPerson?: number;
  grainSoldKgPerPerson?: number;
  grainReceiptsPerPerson?: number;
  grainSpendingPerPerson?: number;
  grainCostOfSalesPerPerson?: number;
  freightEarningsPerPerson?: number;
  /** Remembered liquid reserves, crowns per person. */
  usualReserves: number;
  /** Perceived loss of the household's customary cushion, from zero to one. */
  financialStrain: number;
  health: number;
  wellbeing: number;
  approval: number;
  attitudes: {
    environmentalism: number;
    civicLiberty: number;
    traditionalism: number;
    solidarity: number;
  };
}

/**
 * Read-only population aggregates derived once from authoritative groups at the
 * beginning of a simulation step. They are an execution cache, never model state.
 */
export interface StepPeopleSummary {
  readonly population: number;
  readonly adultPopulation: number;
  readonly employedAdults: number;
  readonly workerPopulation: number;
  readonly employmentRate: number;
  readonly childShare: number;
  readonly seniorShare: number;
  readonly averageEducation: number;
  readonly averageIncome: number;
  readonly averageWealth: number;
  readonly averageHealth: number;
  readonly averageWellbeing: number;
  readonly averageApproval: number;
  readonly occupationShares: Readonly<Record<Sector, number>>;
  readonly occupationCounts: Readonly<Record<Sector, number>>;
  /** Available worker-months by occupation in the current one-month production period. */
  readonly laborCapacity: Readonly<Record<Sector, number>>;
}

/** Ephemeral, immutable summaries available to every rule during one step. */
export interface StepCache {
  readonly peopleByCell: readonly StepPeopleSummary[];
}

type NumericPopulationGroupField = {
  [K in keyof PopulationGroup]-?: NonNullable<PopulationGroup[K]> extends number ? K : never
}[keyof PopulationGroup];

export type PopulationStateField =
  | Exclude<NumericPopulationGroupField, 'id' | 'archetype' | 'count'>
  | keyof PopulationGroup['attitudes'];

type PrimitivePopulationTransitionField = {
  [K in keyof PopulationGroup]-?: PopulationGroup[K] extends string | boolean | null ? K : never
}[keyof PopulationGroup];

export type PopulationTransitionField = PrimitivePopulationTransitionField;

/**
 * Place state and compatibility projections. Dimensionful values are branded so
 * fixtures and direct state edits must name their units explicitly.
 */
export interface Mapxel {
  id: number;
  x: number;
  y: number;
  name: string;
  region: number;
  biome: Biome;

  elevation: number;
  fertility: number;
  minerals: number;
  waterStress: number;
  /** Monthly air temperature and precipitation; snowpack is liquid-water equivalent. */
  airTemperatureC: Celsius;
  precipitationMm: WaterDepth;
  snowpackMm: WaterDepth;
  soilWaterMm: WaterDepth;
  /** Realized atmospheric loss and surface drainage during the current month. */
  evaporationMm: WaterDepth;
  runoffMm: WaterDepth;

  /** Residents. */
  population: People;
  /** Pooled private money, in crowns. */
  cash: Crowns;
  /** Stored food in monthly staple baskets, each weighing 18 kg of dry-grain equivalent. */
  food: PersonMonths;
  /** Latest local notice for potential grain buyers and carriers, in kg. */
  grainRequestKg: Quantity<'kg'>;
  /** Metric tonnes of processed industrial materials. */
  materials: MaterialUnits;
  /** Crowns per person-month of food. */
  price: FoodPrice;
  previousGrainQuote: FoodPrice;
  grainSalesMargin: CrownsPerMonth;
  farmReturnPerWorker: CrownsPerPersonMonth;
  carrierReturnPerWorker: CrownsPerPersonMonth;
  /** Scarcity-implied crowns per person-month of food. */
  scarcityPrice: FoodPrice;

  children: number;
  seniors: number;
  education: number;
  health: number;
  happiness: number;
  approval: number;
  crime: number;
  patrolHours: PatrolHours;
  theftAttempts: Incidents;
  theftsPrevented: Incidents;
  taxablePayroll: Crowns;
  incomeTaxCollected: Crowns;
  businessTaxCollected: Crowns;
  pollution: number;
  infrastructure: number;
  employment: number;
  /** Realized share of monthly food need consumed, capped at 1. */
  foodSecurity: number;
  sportsInterest: number;

  agriculture: number;
  manufacturing: number;
  services: number;
  sports: number;

  /** Gross monetary production rate, in crowns/month. */
  output: CrownsPerMonth;
  /** Food produced during this month, in person-months. */
  foodMade: PersonMonths;
  /** Food consumed during this month, in person-months. */
  foodUsed: PersonMonths;
  /** Net food imported this month, in person-months. */
  foodTraded: PersonMonths;
  businessHealth: number;
  /** Severe food-deprivation deaths reported for this month. */
  starvationDeaths: People;
}

export type Field = {
  [K in keyof Mapxel]: Mapxel[K] extends number ? K : never
}[keyof Mapxel];

type ImmutableNumericMapxelField = 'id' | 'x' | 'y' | 'region' | 'elevation' | 'fertility' | 'minerals';
export type MutableField = Exclude<Field, ImmutableNumericMapxelField>;

/** Tax rates are shares; minimumWage and service/subsidy rates are crowns/person/month. */
export interface Policy {
  incomeTax: number;
  businessTax: number;
  minimumWage: number;
  spending: Record<Service, number>;
  subsidies: Record<Sector, number>;
  laws: Record<Law, boolean>;
}

export type Scope =
  | { kind: 'national' }
  | { kind: 'region'; id: number }
  | { kind: 'cells'; ids: number[] };

export type Action =
  | { type: 'tax'; tax: 'incomeTax' | 'businessTax'; rate: number }
  | { type: 'minimumWage'; amount: number }
  | { type: 'spending'; service: Service; amount: number }
  | { type: 'subsidy'; sector: Sector; amount: number; scope: Scope }
  | { type: 'law'; law: Law; enabled: boolean }
  | {
      type: 'invest';
      project: 'transport' | 'hospital' | 'school' | 'stadium';
      amount: number;
      scope: Scope;
    };

export interface LocalSubsidy {
  sector: Sector;
  amount: number;
  scope: Scope;
  cause: string;
}

/** Monetary budget amounts are crowns for the current monthly step; funding is a [0,1] share. */
export interface Budget {
  revenue: Crowns;
  spending: Crowns;
  interest: Crowns;
  borrowed: Crowns;
  funding: number;
}

/** A settled relocation and the pooled reserves actually paid on that resident cohort's behalf. */
export interface DomesticMove {
  from: number;
  to: number;
  group: PopulationGroupId;
  count: People;
  cashPerPerson: CrownsPerPerson;
  cashPaid: Crowns;
}

/** tick/mandate are months; public/external balances are crowns. */
export interface Model {
  unclaimedEstates?: Record<number, { cash: Crowns; grainKg: import('./units').Quantity<'kg'>; grainCost: Crowns }>;
  /** Omitted by open-country and earlier saves. Chooses the playable society and its active rules. */
  society?: 'agrarian' | 'foundations';
  seed: string;
  archetypeModelVersion: number;
  populationGroups: PopulationGroup[][];
  nextPopulationGroupId: number;
  width: number;
  height: number;
  tick: number;
  mandate: number;
  cells: Mapxel[];
  neighbors: number[][];
  regions: string[];
  policy: Policy;
  localSubsidies: LocalSubsidy[];
  treasury: Crowns;
  debt: Crowns;
  externalCash: Crowns;
  foreignMarket: { port: number; netPay: CrownsPerPersonMonth; fare: CrownsPerPerson; monthlyOfferChance: number };
  /** Overseas residents added through settled outward migration since the opening census. */
  diaspora: People;
  /** Boundary flows recorded this month from actual cohort departures. */
  departures: { cell: number; group: number; archetype: number; count: People; savingsPerPerson: CrownsPerPerson }[];
  domesticMoves: DomesticMove[];
  /** In the agrarian society only used links acquire a freight record. */
  grainRoutes?: Record<string, GrainRoute>;
  /** False when importing a past month whose original game did not record domestic moves. */
  domesticMovesKnown?: boolean;
  /** False for imported months without patrol or incident records. */
  patrolReportKnown?: boolean;
  budget: Budget;
}

export type Metric =
  | 'approval'
  | 'happiness'
  | 'crime'
  | 'foodSecurity'
  | 'population'
  | 'wealth'
  | 'employment'
  | 'pollution'
  | 'output'
  | 'health'
  | 'education'
  | 'price';

/** National/selected-area projection with dimensional totals preserved. */
export interface Summary extends Record<Metric, number> {
  population: People;
  wealth: CrownsPerPerson;
  output: CrownsPerMonth;
  price: FoodPrice;
  treasury: Crowns;
  debt: Crowns;
  food: PersonMonths;
  starvationDeaths: People;
}

type SummaryMetricUnit<Key extends keyof Summary> =
  [QuantityUnit<Summary[Key]>] extends [never]
    ? Key extends 'employment' | 'foodSecurity' | 'crime' ? 'share' : 'index'
    : QuantityUnit<Summary[Key]>;

/** Unit tags keyed by the summary contract; branded fields are compiler-checked. */
export const SUMMARY_METRIC_UNIT_TAGS = {
  approval: 'index',
  happiness: 'index',
  crime: 'share',
  foodSecurity: 'share',
  population: 'people',
  wealth: 'crowns/person',
  employment: 'share',
  pollution: 'index',
  output: 'crowns/month',
  health: 'index',
  education: 'index',
  price: 'crowns/person-month-food',
  treasury: 'crowns',
  debt: 'crowns',
  food: 'person-months-food',
  starvationDeaths: 'people',
} as const satisfies { readonly [Key in keyof Summary]: SummaryMetricUnit<Key> & UnitTag };

/** How each monthly Summary sample combines across a multi-month report. */
export const SUMMARY_METRIC_TEMPORAL_KIND = {
  approval: 'snapshot',
  happiness: 'snapshot',
  crime: 'snapshot',
  foodSecurity: 'snapshot',
  population: 'snapshot',
  wealth: 'snapshot',
  employment: 'snapshot',
  pollution: 'snapshot',
  output: 'rate',
  health: 'snapshot',
  education: 'snapshot',
  price: 'snapshot',
  treasury: 'snapshot',
  debt: 'snapshot',
  food: 'snapshot',
  starvationDeaths: 'period-total',
} as const satisfies Record<keyof Summary, 'snapshot' | 'rate' | 'period-total'>;

export interface Observation {
  cell?: number;
  group?: PopulationGroupId;
  field: MutableField | PopulationStateField | 'count' | 'employed';
  value: number;
  label: string;
}

export type EventLevel = 'INFO' | 'WARNING' | 'CRITICAL';
export const EVENT_LEVEL_MAGNITUDE: Readonly<Record<EventLevel, number>> = {
  INFO: 0.25,
  WARNING: 0.55,
  CRITICAL: 0.9,
};

export interface SimulationEvent {
  place: string;
  property: string;
  value: number;
  level: EventLevel;
  message: string;
}

export interface Cause {
  id: string;
  tick: number;
  rule: string;
  title: string;
  detail: string;
  cells: number[];
  parents: string[];
  observations: Observation[];
  magnitude: number;
  event?: SimulationEvent;
}

export interface Article {
  id: string;
  tick: number;
  category: 'dispatch' | 'economy' | 'politics' | 'culture' | 'briefing';
  headline: string;
  body: string;
  voice: string;
  cell?: number;
  causeIds: string[];
  tone: 'good' | 'bad' | 'neutral';
}

export interface History {
  grain?: { harvestedKg: Quantity<'kg'>; eatenKg: Quantity<'kg'>; missedKg: Quantity<'kg'>; carriedKg: Quantity<'kg'>; births: People };
  council?: import('./foundations').CouncilAccounts;
  tick: number;
  summary: Summary;
  harvest?: HarvestMonth;
}

export interface Game {
  version: 6;
  scenario?: HarvestDistrict;
  model: Model;
  initial: Summary;
  history: History[];
  causes: Cause[];
  articles: Article[];
  actionLog: { tick: number; action: Action; causeId: string }[];
  /** Settled shipments during this month. Older saves resume recording on the next step. */
  foodShipments: { from: number; to: number; amount: PersonMonths; paid?: Crowns; freightPaid?: Crowns }[];
  /** One or more independent causes that last wrote a field in a settled phase. */
  provenance: Record<string, string | string[]>;
  lastEvents: Record<string, number>;
  ended: boolean;
}

type Primitive = string | number | boolean | bigint | symbol | null | undefined;
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends Primitive
    ? T
    : T extends object
      ? { readonly [P in keyof T]: DeepReadonly<T[P]> }
      : T;

export type Account = number | 'treasury' | 'external';

export interface Evidence {
  title: string;
  detail: string;
  cells: number[];
  reads?: (
    | { cell: number; field: MutableField; label: string }
    | { cell: number; group: PopulationGroupId; field: PopulationStateField | 'count' | 'employed'; label: string }
  )[];
  parents?: string[];
}

type DeltaEffect = {
  [F in MutableField]: {
    kind: 'delta';
    cell: number;
    field: F;
    amount: MapxelQuantity<F>;
    evidence?: Evidence;
    eventKey?: string;
  }
}[MutableField];

type TransferEffect =
  | { kind: 'transfer'; from: Account; to: Account; resource: 'cash'; amount: Crowns; domesticMove?: number; service?: 'patrolHours'; tax?: 'income' | 'business'; evidence?: Evidence }
  | { kind: 'transfer'; from: Account; to: Account; resource: 'food'; amount: PersonMonths; evidence?: Evidence }
  | { kind: 'transfer'; from: Account; to: Account; resource: 'materials'; amount: MaterialUnits; evidence?: Evidence };

type TradeEffect =
  | { kind: 'trade'; from: number; to: number; resource: 'food'; amount: PersonMonths; price: FoodPrice; evidence?: Evidence }
  | { kind: 'trade'; from: number; to: number; resource: 'materials'; amount: MaterialUnits; price: MaterialPrice; evidence?: Evidence };

export type Effect =
  | DeltaEffect
  | TransferEffect
  | {
      kind: 'water-transfer';
      cell: number;
      from: WaterSource;
      to: WaterDestination;
      amount: WaterDepth;
      evidence?: Evidence;
    }
  | {
      kind: 'repayDebt';
      amount: Crowns;
    }
  | TradeEffect
  | {
      kind: 'budget';
      value: Budget;
      debtDelta: Crowns;
    }
  | {
      kind: 'event';
      key: string;
      event: SimulationEvent;
      evidence: Evidence;
    }
  | {
      kind: 'population-transfer';
      group: PopulationGroupId;
      from: number;
      to: number;
      amount: number;
      evidence?: Evidence;
    }
  | {
      kind: 'population-transition';
      group: PopulationGroupId;
      cell: number;
      amount: number;
      transition: Partial<Pick<PopulationGroup, PopulationTransitionField>>;
      evidence?: Evidence;
    }
  | {
      kind: 'population-state';
      group: PopulationGroupId;
      cell: number;
      amount: number;
      change: Partial<Record<PopulationStateField, number>>;
      /** An actual cross-border purchase by this cohort, including its transport charge. */
      grainDelivery?: { from: number; to: number; amount: PersonMonths; paid: Crowns; freightPaid: Crowns };
      evidence?: Evidence;
      eventKey?: string;
    }
  | {
      kind: 'population-delta';
      cell: number;
      group?: PopulationGroupId;
      archetype?: ArchetypeId;
      amount: number;
      cause: 'birth' | 'death' | 'emigration';
      foodDeprivation?: true;
      state?: Omit<PopulationGroup, 'id' | 'archetype' | 'count'>;
      evidence?: Evidence;
    };

export const PHASES = [
  'weather',
  'precipitation',
  'snowmelt',
  'evaporation',
  'runoff',
  'production',
  'valuation',
  'familyProvisions',
  'familyAllowance',
  'localGrain',
  'trade',
  'consumption',
  'market',
  'taxation',
  'financing',
  'fiscal',
  'patrol',
  'society',
  'experience',
  'householdBudget',
  'appraisal',
  'behavior',
  'aging',
  'lifeStage',
  'demographics',
  'deprivation',
  'families',
  'migration',
  'migrationAccounts',
  'border',
  'borderAccounts',
  'adaptation',
  'events',
  'projection',
] as const;

export type Phase = typeof PHASES[number];

export const RULE_DIRECTIONS = [
  'mapxel-to-mapxel',
  'mapxel-to-people',
  'people-to-mapxel',
  'people-to-people',
] as const;

export type RuleDirection = typeof RULE_DIRECTIONS[number];

export interface RuleContext {
  model: DeepReadonly<Model>;
  /**
   * step() and traceStep() always provide the one shared step cache. It is optional
   * only for isolated rule execution in tests/devtools, where rules derive a local
   * cache from the supplied immutable snapshot.
   */
  cache?: DeepReadonly<StepCache>;
  random: (cell: number, channel?: string) => number;
  lastEvents: Readonly<Record<string, number>>;
}

export interface Rule {
  id: string;
  direction: RuleDirection;
  phase: Phase;
  after?: readonly string[];
  /**
   * Rules that are split only to respect causal direction can share a random
   * namespace so keyed stochastic choices remain identical across the split.
   */
  randomNamespace?: string;
  description: string;
  run(context: RuleContext): Effect[];
}
