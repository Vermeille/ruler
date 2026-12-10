import { SECTORS, type DeepReadonly, type Mapxel, type Model, type Scope, type Sector, type StepCache, type StepPeopleSummary } from './types';
import { crowns, crownsPerMonth, oneMonthOf, type Crowns } from './units';

export type StepBudgetForecast = {
  revenue: Crowns;
  spending: Crowns;
  interest: Crowns;
  balance: Crowns;
};

export function monthlyPayroll(people: DeepReadonly<StepPeopleSummary>): Crowns {
  return oneMonthOf(crownsPerMonth(people.population * people.averageIncome));
}

/** Once wages have been counted, only the remaining monthly output is taxable as business income. */
// [I] FISCAL-FOUNDATIONS1
export function payableLocalTaxes(model: DeepReadonly<Model>, cell: DeepReadonly<Mapxel>, grossPay: Crowns) {
  const wageTaxDue = grossPay * model.policy.incomeTax;
  const businessTaxDue = Math.max(0, oneMonthOf(cell.output) - grossPay) * model.policy.businessTax;
  const due = wageTaxDue + businessTaxDue;
  const paidShare = due > 0 ? Math.min(1, Math.max(0, cell.cash) / due) : 0;
  return {
    income: crowns(wageTaxDue * paidShare),
    business: crowns(businessTaxDue * paidShare),
  };
}

/** Monthly withholding for residents follows the cash that actually entered the public account. */
// [I] EXPERIENCE-WITHHOLDING1
export function residentIncomeTaxRate(model: DeepReadonly<Model>, cell: DeepReadonly<Mapxel>): number {
  if (model.society !== 'foundations') return model.policy.incomeTax;
  return cell.taxablePayroll > 0 ? cell.incomeTaxCollected / cell.taxablePayroll : 0;
}

function scopeContainsCell(scope: DeepReadonly<Scope>, cell: DeepReadonly<Mapxel>): boolean {
  if (scope.kind === 'national') return true;
  if (scope.kind === 'region') return scope.id === cell.region;
  return scope.ids.includes(cell.id);
}

export function subsidyFor(model: DeepReadonly<Model>, cell: DeepReadonly<Mapxel>, sector: Sector): number {
  let amount = model.policy.subsidies[sector];
  for (const local of model.localSubsidies) {
    if (local.sector === sector && scopeContainsCell(local.scope, cell)) amount = local.amount;
  }
  return amount;
}

/** Crowns owed for one month. Each employed sector worker draws the posted grant once. */
export function monthlyWorkerGrants(model: DeepReadonly<Model>, cell: DeepReadonly<Mapxel>, people: DeepReadonly<StepPeopleSummary>): Crowns {
  return crowns(SECTORS.reduce((sum, sector) => sum + people.occupationCounts[sector] * subsidyFor(model, cell, sector), 0));
}

/**
 * Fiscal execution uses the same step-start people summary as every other rule.
 * This deliberately avoids the persisted human compatibility projections on Mapxel.
 */
// [I] FISCAL-TAX1
// [I] FISCAL-INTEREST1
// [I] FISCAL-FUNDING1
// [I] FISCAL-SPENDING1
export function forecastBudgetForStep(
  model: DeepReadonly<Model>,
  cache: DeepReadonly<StepCache>,
): StepBudgetForecast {
  const publicServices = Object.values(model.policy.spending)
    .reduce((sum, amount) => sum + amount, 0);
  const effectiveTaxRate = 0.7 * model.policy.incomeTax + 0.3 * model.policy.businessTax;
  let revenue = 0;
  let spending = 0;

  for (const cell of model.cells) {
    if (cell.biome === 'water') continue;
    const people = cache.peopleByCell[cell.id];
    if (people.population <= 0) continue;

    if (model.society === 'foundations') {
      const local = payableLocalTaxes(model, cell, monthlyPayroll(people));
      revenue += local.income + local.business;
    } else {
      revenue += cell.output * effectiveTaxRate;
    }
    spending += people.population * publicServices + monthlyWorkerGrants(model, cell, people);
  }

  const interest = model.debt * 0.003;
  return {
    revenue: crowns(revenue),
    spending: crowns(spending),
    interest: crowns(interest),
    balance: crowns(revenue - spending - interest),
  };
}

// [I] FISCAL-BORROW1
export function debtLimitForStep(cache: DeepReadonly<StepCache>): Crowns {
  return crowns(cache.peopleByCell.reduce((sum, people) => sum + people.population, 0) * 30);
}
