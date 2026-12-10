import { SERVICES, type Action, type Mapxel, type Model } from './types';
import { crowns, incidents, materialUnits, patrolHours, people } from './units';
import { randomAt } from './math';
import { openGrainAccounts } from './grain-accounts';

export type CouncilAccounts = Pick<Mapxel, 'taxablePayroll' | 'incomeTaxCollected' | 'businessTaxCollected' | 'patrolHours' | 'theftAttempts' | 'theftsPrevented'>;

/** Reconcile the identical settlement receipts over a group of places or a sequence of months. */
export function totalCouncilAccounts(entries: readonly CouncilAccounts[]): CouncilAccounts {
  let payroll = 0, income = 0, business = 0, hours = 0, attempts = 0, prevented = 0;
  for (const entry of entries) {
    payroll += entry.taxablePayroll;
    income += entry.incomeTaxCollected;
    business += entry.businessTaxCollected;
    hours += entry.patrolHours;
    attempts += entry.theftAttempts;
    prevented += entry.theftsPrevented;
  }
  return { taxablePayroll: crowns(payroll), incomeTaxCollected: crowns(income), businessTaxCollected: crowns(business),
    patrolHours: patrolHours(hours), theftAttempts: incidents(attempts), theftsPrevented: incidents(prevented) };
}

/** Workers are generated from these shares, before the first resident is assigned an occupation. */
export function prepareFarmingTowns(cells: Mapxel[]): void {
  for (const cell of cells) {
    if (cell.biome === 'water') continue;
    cell.agriculture = 0.5 + 0.5 * cell.agriculture;
    cell.services = 1 - cell.agriculture;
    cell.manufacturing = 0;
    cell.sports = 0;
    cell.materials = materialUnits(0);
    cell.sportsInterest = 0;
  }
}

export function openFoundations(model: Model): void {
  model.society = 'foundations';
  model.policy.incomeTax = 0.10;
  model.policy.businessTax = 0.12;
  for (const service of SERVICES) model.policy.spending[service] = service === 'police' ? 0.40 : 0;
  // The opening reserve covers one month of the patrol budget at the opening population.
  model.treasury = crowns(model.cells.reduce((sum, cell) => sum + cell.population, 0) * model.policy.spending.police);
  model.foreignMarket.monthlyOfferChance = 0;
}

export function openAgrarian(model: Model): void {
  model.society = 'agrarian';
  model.grainRoutes = {};
  model.unclaimedEstates = {};
  for (const cell of model.cells) {
    let expected = 0, assigned = 0;
    for (const group of model.populationGroups[cell.id]) {
      expected += group.count;
      group.count = Math.round(expected) - assigned;
      assigned += group.count;
      const [youngest, oldest] = group.lifeStage === 'child' ? [0, 18] : group.lifeStage === 'adult' ? [18, 65] : [65, 81];
      group.age = youngest + Math.floor(randomAt(model.seed, cell.id, group.id, 'opening-age') * (oldest - youngest) * 12) / 12;
    }
    model.populationGroups[cell.id] = model.populationGroups[cell.id].filter(group => group.count > 0);
    cell.population = people(assigned);
    cell.pollution = 0;
  }
  openGrainAccounts(model);
  model.externalCash = crowns(0);
  model.treasury = crowns(0);
  model.policy.incomeTax = 0;
  model.policy.businessTax = 0;
  for (const service of SERVICES) model.policy.spending[service] = 0;
  model.foreignMarket.monthlyOfferChance = 0;
}

export function availableInFoundations(action: Action): boolean {
  switch (action.type) {
    case 'tax': return true;
    case 'spending': return action.service === 'police';
    case 'subsidy': return action.sector === 'agriculture';
    case 'invest': return action.project === 'transport';
    case 'law': return action.law === 'foodPriceControls' || action.law === 'freeMovement';
    case 'minimumWage': return false;
  }
}
