import { t } from '../i18n';
import { formatDecimal } from './format';

type Template = { message: string; pattern: RegExp; terms: Readonly<Record<number, true>> };

/** Saved reports predate message keys. Match known sentences without deriving historical values again. */
export function template(message: string, ...termPositions: number[]): Template {
  const escaped = message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp('^' + escaped.replace(/\\\{\d+\\\}/g, '(.{1,160}?)') + '$');
  const terms = Object.fromEntries(termPositions.map(position => [position, true] as const));
  return { message, pattern, terms };
}

function capturedText(value: string): string {
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) return value;
  const number = Number(value.replaceAll(',', ''));
  const decimalPlaces = Math.min(value.split('.')[1]?.length ?? 0, 20);
  return Number.isFinite(number)
    ? formatDecimal(number, { minimumFractionDigits: decimalPlaces, maximumFractionDigits: decimalPlaces })
    : value;
}

export function recordedText(message: string, templates: readonly Template[]): string {
  for (const { message: key, pattern, terms } of templates) {
    const match = pattern.exec(message);
    if (match) return t(key, match.slice(1).map((value, index) => terms[index + 1] ? t(value) : capturedText(value)));
  }
  return t(message);
}

const causeTitles = [
  template('A grain seller tests a price in {1}'),
  template('Residents take up farming in {1}'),
  template('Residents take up carrying grain in {1}'),
  template('Hunger costs lives in {1}'),
  template('{1}: a new cohort is born'),
  template('{1}: food deprivation causes deaths'),
  template('Food hardship in {1}'),
  template('Support ebbs in {1}'),
  template('Assembly restrictions cost support in {1}'),
  template('{1}: archetype #{2} moves toward {3}'),
  template('{1}: residents switch jobs into {2}', 2),
  template('{1}: residents retrain for {2}', 2),
  template('Liquid reserves fall in {1}'),
  template('Households in {1} feel the loss of their cushion'),
  template('Money worries weigh on residents of {1}'),
  template('Residents of {1} relocate to {2}'),
  template('{1}: {2} follows residents', 2),
  template('{1}: workers lose jobs'),
  template('{1}: residents find work'),
  template('High evaporative demand in {1}'),
  template('Residents of {1} take work overseas'),
  template('{1}: crime pressure rises'),
  template('{1}: crime pressure recedes'),
  template('Theft attempts in {1}'),
  template('Theft report from {1}'),
  template('Residents assess safety in {1}'),
  template('{1} collected in {2}', 1),
  template('Patrol wages in {1}'),
  template('{1}: local harvest falls short of monthly needs'),
  template('Food flows from {1} to {2}'),
  template('{1}: food supplies fall short'),
  template('{1}: food supplies recover'),
  template('{1}: food prices rise'),
  template('{1}: food prices ease'),
  template('{1}: restaurants and shops struggle'),
];

const causeDetails = [
  template('Group #{1} sold {2} kg at ₡{3}/kg. Each seller earned a margin of ₡{4} and now asks ₡{5}/kg.'),
  template('Local farmers earned ₡{1} per worker including food kept to eat. Carriers earned ₡{2} per worker in freight and resale margin.'),
  template('Group #{1} accumulated {2} missed ration-days and lost {3} residents.'),
  template("{1} children are born to local adults. Most inherit a parent's archetype; a small share varies."),
  template('{1} members of this cohort die; age, health and food access determine its share of local food-related mortality.'),
  template('The local food basket cost ₡{1} per 18 kg and households met {2}% of their staple needs. This group held ₡{3} per person in reserve.'),
  template("This group's wellbeing stood at {1}%. Its experience reduced approval by {2} percentage points this month."),
  template("Assembly restrictions contributed a fall of {1} percentage points to this group's approval this month."),
  template('Group #{1} moved with a claim of ₡{2} per resident, based on the private cash at its origin when it left.'),
  template('{1} {2} residents of archetype #{3} change occupation because local opportunity, policy, education access, and adaptability make {4} materially more attractive.', 2, 4),
  template('A resident in this group took home ₡{1} and faced ₡{2} of essential bills this month. Liquid reserves changed by ₡{3} per person after household pooling.'),
  template('Reserves of ₡{1} per person fell short of the accustomed ₡{2}. The group’s perceived loss reached {3}%.'),
  template('Group #{1} sought to relocate.'),
  template('{1} moves from {2}% to {3}% because this mapxel now contains a different mix of resident states. The mapxel field is a compatibility projection of people, not an independent social variable.', 1),
  template('{1} residents of archetype #{2} {3} because local firms can support a different number of jobs. Adaptability, education, and occupation viability decide who is affected.', 3),
  template('At {1} °C, evapotranspiration requested {2} mm from a root zone holding {3} mm.'),
  template("This group's search intensity and the overseas labor market implied {1} expected job leads this month. The overseas offer paid ₡{2} per worker per month after tax. Home earnings were ₡{3} after tax. Reaching the job cost ₡{4} per person."),
  template('Resident circumstances imply a {1}% safety-need penalty from crime pressure. At the start of the month, reserves averaged ₡{2} per resident locally and ₡{3} in neighboring places. {4}% of working-age residents were unemployed.'),
  template('{1} thefts were attempted among {2} residents. Local circumstances implied {3} expected attempts this month.'),
  template('There were {1} attempted thefts. Officers intercepted {2} during {3} hours on patrol. {4} thefts were completed.'),
  template('{1} thefts were completed among {2} residents this month.'),
  template('Gross personal earnings were ₡{1} and local output was ₡{2}. The {3} bill payable from the local private account was ₡{4} before settlement.', 3),
  template('{1} farm workers tended {2} ha and harvested {3} kg of staple grain. The root zone held {4} mm of water.'),
  template('{1} person-months of food offered along a neighboring road. Settlement is limited by available stock and cash. Transport links determine how quickly shortages can be relieved.'),
  template("Households could meet {1}% of this month's food needs. Farms produced {2} person-months; net neighboring trade was {3} person-months."),
  template('{1} crossed its {2} alert threshold of {3}.', 1, 2),
];

const settlementSuffixes = [
  template('The settled flow was {1} mm ({2} m³ on this mapxel).'),
  template('Of the ₡{1} claimed, ₡{2} reached the destination.'),
  template('The treasury paid ₡{1} in wages for {2} officer-hours.'),
  template('The treasury received ₡{1} in {2} tax.', 2),
  template('Of {1} residents seeking to move, {2} arrived.'),
];

export function recordedTitleText(message: string): string {
  return recordedText(message, causeTitles);
}

export function recordedDetailText(message: string): string {
  const ending = / (The settled flow was |Of the ₡|The treasury paid ₡|The treasury received ₡|Of [\d,.]+ residents seeking to move, )/.exec(message);
  if (!ending) return recordedText(message, causeDetails);
  return recordedText(message.slice(0, ending.index), causeDetails) + ' '
    + recordedText(message.slice(ending.index + 1), settlementSuffixes);
}
