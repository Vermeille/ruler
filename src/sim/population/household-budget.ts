import { clamp } from '../math';
import { residentIncomeTaxRate } from '../budget';
import { crownsPerPersonMonth } from '../units';
import { archetypeAt } from './archetypes';
import { takeHomePay } from './living-conditions';
import { cohortResponse, type Place } from './response';

const FIXED_MONTHLY_BILLS = crownsPerPersonMonth(1.5);
// The monthly food bill includes the 18 kg staple basket and other foods priced relative to it.
const FOOD_BILL_TO_STAPLE_PRICE = 1.7;
function essentials(place: Place) {
  return crownsPerPersonMonth(FIXED_MONTHLY_BILLS + FOOD_BILL_TO_STAPLE_PRICE * place.price);
}
const LIQUID_SAVING_SHARE = 0.25;
const SHARED_CASH_ADJUSTMENT = 0.01;

// [I] EXPERIENCE-WEALTH1
export const householdSavingRule = cohortResponse('households.saving', 'mapxel-to-people', 'householdBudget',
  'Net earnings after essential bills change a resident’s liquid reserves.', 'wealth',
  (group, place, model) => {
    const balance = takeHomePay(group.income, residentIncomeTaxRate(model, place)) - essentials(place);
    const localCashPerResident = place.cash / Math.max(1e-12, place.population);
    return Math.max(-group.wealth, balance * LIQUID_SAVING_SHARE + (localCashPerResident - group.wealth) * SHARED_CASH_ADJUSTMENT);
  },
  (group, place, value, model) => {
    if (group.count < 2 || group.wealth < group.usualReserves * 0.75
        || group.wealth + value >= group.usualReserves * 0.75) return;
    const foundations = model.society === 'foundations';
    const net = takeHomePay(group.income, residentIncomeTaxRate(model, place));
    return { title: `Liquid reserves fall in ${place.name}`,
      detail: `A resident in this group took home ₡${net.toFixed(2)} and faced ₡${essentials(place).toFixed(2)} of essential bills this month. Liquid reserves changed by ₡${value.toFixed(2)} per person after household pooling.`,
      cells: [place.id], parents: !foundations && group.income > 0 ? ['policy:incomeTax'] : [], reads: [
        { cell: place.id, group: group.id, field: 'income', label: 'Gross earnings (crowns/person/month)' },
        { cell: place.id, field: 'price', label: 'Price per 18 kg staple basket (crowns)' },
        { cell: place.id, field: 'cash', label: 'Pooled private cash (crowns)' },
        ...(foundations && group.income > 0 ? [
          { cell: place.id, field: 'incomeTaxCollected' as const, label: 'Income tax actually collected (crowns)' },
          { cell: place.id, field: 'taxablePayroll' as const, label: 'Taxable gross pay (crowns)' },
        ] : []),
      ] };
  });

// [I] EXPERIENCE-RESERVEMEMORY1
export const reserveMemoryRule = cohortResponse('memory.usual-reserves', 'people-to-people', 'appraisal',
  'The remembered savings cushion adjusts one twelfth of the gap to actual reserves each month.', 'usualReserves',
  group => (group.wealth - group.usualReserves) / 12);

// [I] EXPERIENCE-RESERVELOSS1
export const financialStrainRule = cohortResponse('psychology.reserve-loss', 'people-to-people', 'appraisal',
  'Losing part of a customary savings cushion gradually creates financial strain.', 'financialStrain',
  group => {
    // One crown is the minimum reference cushion. A few missing coins need not count as a total loss.
    const missingShare = clamp((group.usualReserves - group.wealth) / Math.max(1, group.usualReserves));
    return (missingShare - group.financialStrain) / 3;
  },
  (group, place, value) => {
    if (group.count < 2 || group.financialStrain >= 0.2 || group.financialStrain + value < 0.2) return;
    return { title: `Households in ${place.name} feel the loss of their cushion`,
      detail: `Reserves of ₡${group.wealth.toFixed(2)} per person fell short of the accustomed ₡${group.usualReserves.toFixed(2)}. The group’s perceived loss reached ${Math.round((group.financialStrain + value) * 100)}%.`,
      cells: [place.id], reads: [
        { cell: place.id, group: group.id, field: 'wealth', label: 'Current reserves (crowns/person)' },
        { cell: place.id, group: group.id, field: 'usualReserves', label: 'Remembered reserves (crowns/person)' },
      ] };
  });

// [I] EXPERIENCE-FINANCIALCOMFORT1
export const financialComfortRule = cohortResponse('wellbeing.financial-strain', 'people-to-people', 'behavior',
  'Financial strain weighs on wellbeing in proportion to the household’s material priorities.', 'wellbeing',
  (group, _place, model) => -0.024 * group.financialStrain
    * archetypeAt(model.seed, group.archetype, model.archetypeModelVersion).values.materialism,
  (group, place, _value, model) => {
    if (group.financialStrain < 0.2 || group.count < 2 || model.tick % 12 !== 0) return;
    return { title: `Money worries weigh on residents of ${place.name}`,
      detail: 'The loss of accustomed savings reduced this group’s wellbeing this month.',
      cells: [place.id], reads: [{ cell: place.id, group: group.id, field: 'financialStrain', label: 'Perceived reserve loss (share)' }] };
  });

export const householdPsychologyRules = [householdSavingRule, reserveMemoryRule, financialStrainRule, financialComfortRule] as const;
