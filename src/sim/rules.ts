import {
  consumptionRule,
  marketRule,
  productionRule,
  manufacturingRule,
  outputRule,
  exportReceiptsRule,
  tradeRule,
} from './rules/economy';
import { environmentRule, populationEnvironmentImpactRule, waterStressRecoveryRule } from './rules/environment';
import { eventRule } from './rules/events';
import { populationAggregationRule } from './population/aggregation';
import {
  populationExperienceRule,
  populationExperienceRules,
  populationInternalAttitudesRule,
  earningsRule, nextMonthEarningsRule,
} from './population/experience';
import { localTheftsRule, observedSafetyRule, populationCrimeRule, theftAttemptsRule } from './population/crime';
import { populationEmploymentRule } from './population/employment';
import { populationAgingRule, populationLifeStageRule } from './population/aging';
import {
  populationDemographicsRule,
  populationStarvationRule,
  starvationReportRule,
} from './population/demographics';
import { migrationCashRule, migrationRule } from './population/migration';
import { entryOccupationRule, retrainingRule } from './population/retraining';
import { financingRule, fiscalRule, taxationRule } from './rules/state';
import type { Model, Rule } from './types';
import { weatherRules } from './rules/weather';
import { foreignJobRule, departingSavingsRule } from './population/border';
import { householdPsychologyRules } from './population/household-budget';
import { missedMealsRule, hungryGroupDeathsRule, farmFamilyBirthsRule } from './agrarian-demography';
import { sellerPriceRule, marketBoardRule, workReturnsRule, observableWorkRule } from './agrarian-livelihoods';
import { storeFarmHarvestRule } from './rules/farms';
import { grainNoticesRule, grainPathsRule } from './rules/grain-paths';
import { familyProvisionsRule, familyFoodMoneyRule, ownGrainMealsRule, localGrainMarketRule, grainMealReportRule, grainMealWellbeingRule } from './grain-market';

export {
  consumptionRule,
  environmentRule,
  populationEnvironmentImpactRule,
  waterStressRecoveryRule,
  eventRule,
  financingRule,
  fiscalRule,
  marketRule,
  migrationRule,
  migrationCashRule,
  productionRule,
  manufacturingRule,
  outputRule,
  exportReceiptsRule,
  populationAggregationRule,
  populationExperienceRule,
  populationExperienceRules,
  populationInternalAttitudesRule,
  populationCrimeRule,
  populationEmploymentRule,
  populationAgingRule,
  populationLifeStageRule,
  populationDemographicsRule,
  populationStarvationRule,
  starvationReportRule,
  entryOccupationRule,
  retrainingRule,
  taxationRule,
  tradeRule,
};

export const defaultRules: readonly Rule[] = Object.freeze([
  ...weatherRules,
  theftAttemptsRule,
  localTheftsRule,
  productionRule,
  manufacturingRule,
  outputRule,
  exportReceiptsRule,
  tradeRule,
  consumptionRule,
  marketRule,
  taxationRule,
  financingRule,
  fiscalRule,
  environmentRule,
  populationEnvironmentImpactRule,
  waterStressRecoveryRule,
  populationEmploymentRule,
  ...populationExperienceRules,
  ...householdPsychologyRules,
  populationCrimeRule,
  populationAgingRule,
  populationLifeStageRule,
  populationDemographicsRule,
  populationStarvationRule,
  starvationReportRule,
  migrationRule,
  migrationCashRule,
  entryOccupationRule,
  retrainingRule,
  eventRule,
  foreignJobRule,
  departingSavingsRule,
  populationAggregationRule,
].map(rule => {
  if (rule.after) Object.freeze(rule.after);
  return Object.freeze(rule);
}));

// The first society has farms, markets and domestic movement. Later institutions belong to the open country.
const advancedRules = new Set([manufacturingRule, foreignJobRule, departingSavingsRule, financingRule, environmentRule, populationEnvironmentImpactRule]);
const foundationRules = Object.freeze(defaultRules.filter(rule => !advancedRules.has(rule))
  .map(rule => {
    if (rule === earningsRule) return Object.freeze(nextMonthEarningsRule);
    if (rule === populationCrimeRule) return Object.freeze(observedSafetyRule);
    return rule;
  }));

export function rulesFor(model: Pick<Model, 'society'>): readonly Rule[] {
  if (model.society === 'agrarian') return agrarianRules;
  return model.society === 'foundations' ? foundationRules : defaultRules;
}

const agrarianRules: readonly Rule[] = Object.freeze([
  ...weatherRules, productionRule, populationAgingRule, populationLifeStageRule, populationAggregationRule,
  storeFarmHarvestRule, familyProvisionsRule, familyFoodMoneyRule, ownGrainMealsRule, localGrainMarketRule, grainPathsRule, grainNoticesRule, grainMealReportRule, grainMealWellbeingRule,
  sellerPriceRule, marketBoardRule, workReturnsRule, observableWorkRule, missedMealsRule, hungryGroupDeathsRule, farmFamilyBirthsRule,
]);
