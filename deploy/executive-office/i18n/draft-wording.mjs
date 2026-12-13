const incomeTax = /\bimp[oô]t(?:s)? sur (?:le|les) revenus?\b/gu;
const businessTax = /\bimp[oô]t(?:s)? sur (?:les (?:entreprises|soci[eé]t[eé]s|b[eé]n[eé]fices)|la soci[eé]t[eé])\b/gu;
const taxName = /\bimp[oô]t(?:s)? sur (?:(?:le|les) revenus?|les (?:entreprises|soci[eé]t[eé]s|b[eé]n[eé]fices)|la soci[eé]t[eé])\b/u;
const restorePrevious = /(?<!\p{L})(?:r[eé]tablissez(?:-le)?|r[eé]tablir|revenez au|revenir au) (?:le )?(?:taux (?:pr[eé]c[eé]dent|ant[eé]rieur)|taux d['’]origine)\b/gu;
const restoreFixed = /(?<!\p{L})(?:r[eé]tablissez(?:-le)?|r[eé]tablir|revenez à|revenir à)\s+(?:(?:le|un) taux (?:à|de)\s+|à\s+)?(\d+(?:\.\d+)?\s*%)/gu;
const frenchNumber = {
  un: 'one', une: 'one', deux: 'two', trois: 'three', quatre: 'four', cinq: 'five',
  six: 'six', sept: 'seven', huit: 'eight', neuf: 'nine', dix: 'ten', onze: 'eleven', douze: 'twelve',
};
const units = { mois: 'months', an: 'years', ans: 'years', 'année': 'years', 'années': 'years', semaine: 'weeks', semaines: 'weeks', jour: 'days', jours: 'days' };
const duration = /\b(?:pendant|durant|pour(?:\s+une\s+dur[eé]e\s+de)?)\s+(?:les\s+)?(\d+(?:\.\d+)?|\p{L}+)\s+(?:(?:prochains?|prochaines?)\s+)?(mois|ans?|ann[eé]es?|semaines?|jours?)\b(?:\s+(?:prochains?|prochaines?)\b)?/gu;

function frenchText(text) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

// Supply fiscal vocabulary to the recovered wording guards. Clause quotes,
// full draft text, and the offsets used for editing remain in the player's words.
export function fiscalWording(text) {
  const wording = frenchText(text);
  if (!taxName.test(wording) && !/(?<!\p{L})(?:r[eé]tablissez|r[eé]tablir|revenez au taux|revenir au taux)\b/u.test(wording)) return text;
  return wording
    .replace(/(\d),(\d+)(?=\s*(?:%|pour cent\b))/gu, '$1.$2')
    .replace(/\bpour cent\b/gu, '%')
    .replace(incomeTax, 'income tax')
    .replace(businessTax, 'business tax')
    .replace(/\b(taux (?:national |normal |habituel |ordinaire )?d[e'’](?: l['’])?)(?=income tax|business tax)/gu, '')
    .replace(/l['’](?=income tax|business tax)/gu, 'the ')
    .replace(/(?<!\p{L})(?:fixez|fixer|fixons|portez|porter|ramenez|ramener|mettez|mettre|[eé]tablissez|[eé]tablir)\b/gu, 'set')
    .replace(/\b(?:puis|ensuite) (?=(?:r[eé]tablissez|r[eé]tablir|revenez|revenir)\b)/gu, 'then ')
    .replace(restorePrevious, 'restore the previous rate')
    .replace(restoreFixed, 'restore $1')
    .replace(/\b(?:passe|passera|est fix[eé]|est port[eé]) à(?=\s)/gu, 'à')
    .replace(/\b(?<tax>income tax|business tax) (?:national )?à\s*(?<rate>\d+(?:\.\d+)?\s*%)/gu, 'set $<tax> to $<rate>')
    .replace(/\bset\s+(?:le\s+)?set\b/gu, 'set')
    .replace(/\b(?:prochain mois|mois prochain)\b/gu, 'next month')
    .replace(/\b(?:pendant|durant|pour) le next month\b/gu, 'for the next month')
    .replace(duration, (match, number, unit) => /^\d/u.test(number) || Object.hasOwn(frenchNumber, number)
      ? `for ${frenchNumber[number] ?? number} ${units[unit] ?? 'years'}`
      : match)
    .replace(/\btemporairement\b/gu, 'temporarily')
    .replace(/\b(?:d[eé]finitivement|de fa[cç]on permanente|sans date de fin|pour une dur[eé]e ind[eé]termin[eé]e)\b/gu, 'permanently');
}

// The automatic rule reads one national share from the preceding settlement.
// Recognize the complete predicate before passing its terms to that validator.
const frenchTrigger = /\b(?:si|lorsque|quand)\b/u;
const employment = /\b(?:sans emploi|ch[oô]mage|sans travail)\b/u;
const conditionalStart = /^(?:si|lorsque|quand) (?<predicate>.+?)[,;]\s+(?<command>.+)$/u;
const conditionalEnd = /^(?<command>.+?)\s+(?:seulement )?(?:si|lorsque|quand) (?<predicate>.+)$/u;
const employmentPredicate = /^(?<comparison>plus de|moins de) (?<threshold>\d+(?:\.\d+)?\s*%) (?:des|d['’])\s*(?:adultes|personnes|r[eé]sidents) en [âa]ge de travailler (?:[eé]taient|[eé]tait|sont) sans emploi (?:lors du|au|pendant le|durant le) (?:dernier mois arr[êe]t[eé]|mois pr[eé]c[eé]dent(?: arr[êe]t[eé])?|dernier mois clos)[.!?]?$/u;
const nationalRate = /^(?:appliquez|appliquer|fixez|fixer|set) (?:un |le )?(?:taux )?(?:national )?(?:de )?(?<rate>\d+(?:\.\d+)?\s*%) (?:à|sur|pour) (?:the )?(?<tax>income tax|business tax)[.!?]?$/u;
const setRate = /^(?:set\s+)*(?:le\s+|the\s+)?set (?<tax>income tax|business tax) to (?<rate>\d+(?:\.\d+)?\s*%)[.!?]?$/u;

export function conditionalTaxWording(text, actions) {
  const original = frenchText(text);
  if (!taxName.test(original)) return text;
  const wording = fiscalWording(text);
  const automatic = actions.some(action => action.type === 'conditionalTax');
  if (!automatic) {
    if (actions.some(action => action.type === 'tax') && frenchTrigger.test(original) && employment.test(original)) {
      throw new Error('The proposed rate does not implement the explicit employment condition in the draft.');
    }
    return wording;
  }
  const clause = (conditionalStart.exec(wording) ?? conditionalEnd.exec(wording))?.groups;
  const predicate = clause && employmentPredicate.exec(clause.predicate)?.groups;
  const command = clause && (nationalRate.exec(clause.command) ?? setRate.exec(clause.command))?.groups;
  if (!predicate || !command) return wording;
  const comparison = predicate.comparison === 'plus de' ? 'more than' : 'less than';
  return `if ${comparison} ${predicate.threshold} of working-age adults were out of work in the previous settled month, set the national ${command.tax} rate to ${command.rate}.`;
}
