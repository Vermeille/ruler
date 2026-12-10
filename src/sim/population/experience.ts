import { clamp } from '../math';
import { residentIncomeTaxRate } from '../budget';
import type { Archetype, Rule } from '../types';
import { archetypeAt } from './archetypes';
import { cultureAccess, foodAccess, housingAccess, localEarnings, localPopulation, needWeights, purchasingPower, takeHomePay } from './living-conditions';
import { cohortResponse, type Reaction, type ResponseEvidence } from './response';

const MONTHLY_WELLBEING_ADJUSTMENT = 0.1;

// All nine rules see the same opening wellbeing. Their sum is 10% of the gap
// to the resident's needs-weighted satisfaction, with one inspectable input per need.
function wellbeingNeed(
  id: string, need: keyof Archetype['needs'], direction: Rule['direction'],
  description: string, satisfaction: Reaction, evidence?: ResponseEvidence,
): Rule {
  return cohortResponse(id, direction, 'experience', description, 'wellbeing', (group, place, model, cache) => {
    const archetype = archetypeAt(model.seed, group.archetype, model.archetypeModelVersion);
    const share = needWeights(archetype.needs)[need];
    return MONTHLY_WELLBEING_ADJUSTMENT * share * (satisfaction(group, place, model, cache) - group.wellbeing);
  }, evidence);
}

// [I] EXPERIENCE-WELLBEING1
// [I] EXPERIENCE-WEALTHBUFFER1
export const foodAccessWellbeingRule = wellbeingNeed('wellbeing.food-access', 'food', 'mapxel-to-people',
  'Food access contributes to wellbeing. Cash reserves cushion dear or scarce staple food.',
  (group, place) => foodAccess(place.foodSecurity, place.price, group.wealth),
  (group, place, change, model) => {
    if (group.count < 5 || change > -0.01 || model.tick % 3 !== 0) return;
    return {
      title: `Food hardship in ${place.name}`,
      detail: `The local food basket cost ₡${place.price.toFixed(2)} per 18 kg and households met ${Math.round(place.foodSecurity * 100)}% of their staple needs. This group held ₡${group.wealth.toFixed(2)} per person in reserve.`,
      cells: [place.id],
      reads: [
        { cell: place.id, field: 'foodSecurity', label: 'Share of staple needs met' },
        { cell: place.id, field: 'price', label: 'Price of an 18 kg staple basket (crowns)' },
        { cell: place.id, group: group.id, field: 'wealth', label: 'Liquid reserves (crowns/person)' },
      ],
    };
  });

export const purchasingPowerRule = wellbeingNeed('wellbeing.purchasing-power', 'income', 'mapxel-to-people',
  'Take-home pay and accessible savings buy more when staple prices are lower.',
  (group, place, model) => purchasingPower(takeHomePay(group.income, residentIncomeTaxRate(model, place)), group.wealth, place.price));

export const employmentWellbeingRule = wellbeingNeed('wellbeing.employment', 'employment', 'people-to-people',
  'Employment contributes to a working-age resident’s sense of wellbeing.',
  group => group.lifeStage === 'adult' ? (group.employed ? 1 : 0.2) : 0.7);

export const safetyWellbeingRule = wellbeingNeed('wellbeing.safety', 'safety', 'mapxel-to-people',
  'Local crime pressure reduces how much of a resident’s need for safety is met.',
  (_group, place) => 1 - place.crime);

export const wellbeingNeedRules = [
  foodAccessWellbeingRule,
  purchasingPowerRule,
  employmentWellbeingRule,
  safetyWellbeingRule,
  wellbeingNeed('wellbeing.health', 'health', 'people-to-people',
    'Residents experience their own current health.', group => group.health),
  wellbeingNeed('wellbeing.housing', 'housing', 'mapxel-to-people',
    'Crowding lowers housing satisfaction.', (_group, place, model, cache) => housingAccess(localPopulation(model, place.id, cache))),
  wellbeingNeed('wellbeing.education', 'education', 'mapxel-to-people',
    'Residents experience local access to education.', (_group, place) => place.education),
  wellbeingNeed('wellbeing.environment', 'environment', 'mapxel-to-people',
    'Cleaner air contributes to wellbeing.', (_group, place) => 1 - place.pollution),
  wellbeingNeed('wellbeing.culture', 'culture', 'mapxel-to-people',
    'Delivered cultural support contributes to cultural satisfaction.', (_group, _place, model) => cultureAccess(model)),
] as const;

// [I] EXPERIENCE-INCOME1
const earningsChange: Reaction = (group, place, model, cache) => {
  const target = group.lifeStage === 'adult' && group.employed
    ? localEarnings(place.output, localPopulation(model, place.id, cache), group.education)
    : 0;
  return (target - group.income) * 0.18;
};
export const earningsRule = cohortResponse('employment.earnings', 'mapxel-to-people', 'experience',
  'Monthly gross earnings adjust toward local output per resident for employed adults.', 'income', earningsChange);

/** The opening wage is taxed and paid this month. A change in earnings applies to the next payslip. */
// [I] EXPERIENCE-WITHHOLDING1
export const nextMonthEarningsRule = cohortResponse('employment.next-month-earnings', 'mapxel-to-people', 'adaptation',
  'After wages have been taxed and paid, employers revise gross earnings for the next month.', 'income', earningsChange);

// [I] EXPERIENCE-HEALTH1
const healthAccessRule = cohortResponse('health.local-care', 'mapxel-to-people', 'experience',
  'Resident health closes 4% of the gap to local health conditions each month.', 'health',
  (group, place) => (place.health - group.health) * 0.04);

// [I] EXPERIENCE-EDUCATION1
const learningRule = cohortResponse('education.local-learning', 'mapxel-to-people', 'experience',
  'Residents learn from local education access, with children learning fastest.', 'education',
  (group, place, model) => {
    if (group.lifeStage === 'senior') return 0;
    const affinity = archetypeAt(model.seed, group.archetype, model.archetypeModelVersion).affinities.education;
    const target = clamp(place.education + (affinity - 0.5) * 0.18);
    return (target - group.education) * (group.lifeStage === 'child' ? 0.02 : 0.005);
  });

// [I] EXPERIENCE-APPROVAL1
export const livedApprovalRule = cohortResponse('politics.lived-approval', 'people-to-people', 'behavior',
  'Political approval gradually follows a resident’s experienced wellbeing.', 'approval',
  group => {
    const target = 0.5 + (group.wellbeing - 0.5) * 0.55;
    return (target - group.approval) * 0.08;
  }, (group, place, change) => {
    if (group.count < 5 || group.approval < 0.5 || group.approval + change >= 0.5) return;
    return {
      title: `Support ebbs in ${place.name}`,
      detail: `This group's wellbeing stood at ${Math.round(group.wellbeing * 100)}%. Its experience reduced approval by ${(-100 * change).toFixed(2)} percentage points this month.`,
      cells: [place.id], reads: [{ cell: place.id, group: group.id, field: 'wellbeing', label: 'Experienced wellbeing' }],
    };
  });

// [I] EXPERIENCE-LIBERTY1
export const assemblyApprovalRule = cohortResponse('politics.assembly-rights', 'mapxel-to-people', 'behavior',
  'Freedom of assembly contributes to approval according to the resident’s own civic values.', 'approval',
  (group, _place, model) => 0.08 * group.attitudes.civicLiberty * (model.policy.laws.publicAssembly ? 0.035 : -0.18),
  (group, place, change) => {
    if (group.count < 5 || group.approval < 0.5 || group.approval + change >= 0.5) return;
    return {
      title: `Assembly restrictions cost support in ${place.name}`,
      detail: `Assembly restrictions contributed a fall of ${(-100 * change).toFixed(2)} percentage points to this group's approval this month.`,
      cells: [place.id], parents: ['policy:law:publicAssembly'],
      reads: [{ cell: place.id, group: group.id, field: 'civicLiberty', label: 'Value placed on civic liberty' }],
    };
  });

// [I] EXPERIENCE-ENVIRONMENTALISM1
export const environmentalAttitudeRule = cohortResponse('attitudes.local-pollution', 'mapxel-to-people', 'experience',
  'Exposure to pollution slowly increases concern for the environment.', 'environmentalism',
  (group, place, model) => {
    const baseline = archetypeAt(model.seed, group.archetype, model.archetypeModelVersion).values.environmentalism;
    return (clamp(baseline + (place.pollution - 0.2) * 0.2) - group.attitudes.environmentalism) * 0.003;
  });

// [I] EXPERIENCE-LIBERTY1
const libertyAttitudeRule = cohortResponse('attitudes.assembly-rights', 'mapxel-to-people', 'experience',
  'Living under assembly restrictions slowly increases the value a resident places on civic liberty.', 'civicLiberty',
  (group, _place, model) => {
    const baseline = archetypeAt(model.seed, group.archetype, model.archetypeModelVersion).values.civicLiberty;
    return (clamp(baseline + (model.policy.laws.publicAssembly ? 0 : 0.08)) - group.attitudes.civicLiberty) * 0.002;
  });

// [I] ATTITUDE-SOLIDARITY1
export const solidarityRule = cohortResponse('attitudes.solidarity', 'people-to-people', 'behavior',
  'Lower wellbeing slowly strengthens solidarity.', 'solidarity',
  (group, _place, model) => {
    const baseline = archetypeAt(model.seed, group.archetype, model.archetypeModelVersion).values.solidarity;
    return (clamp(baseline + (1 - group.wellbeing) * 0.1) - group.attitudes.solidarity) * 0.002;
  });

// [I] ATTITUDE-TRADITIONALISM1
const traditionalismRule = cohortResponse('attitudes.traditionalism', 'people-to-people', 'behavior',
  'Lower wellbeing slowly strengthens attachment to tradition.', 'traditionalism',
  (group, _place, model) => {
    const baseline = archetypeAt(model.seed, group.archetype, model.archetypeModelVersion).values.traditionalism;
    return (clamp(baseline + (1 - group.wellbeing) * 0.05) - group.attitudes.traditionalism) * 0.001;
  });

export const populationExperienceRules = [
  ...wellbeingNeedRules, earningsRule, healthAccessRule, learningRule, livedApprovalRule, assemblyApprovalRule,
  environmentalAttitudeRule, libertyAttitudeRule, solidarityRule, traditionalismRule,
] as const;

export { foodAccessWellbeingRule as populationExperienceRule, solidarityRule as populationInternalAttitudesRule };
