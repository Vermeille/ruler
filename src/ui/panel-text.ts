import { locale, t } from '../i18n';
import { describeAction } from '../sim/policy';
import type { Action, Article, Cause, Game, Model, Scope } from '../sim/types';
import { formatDecimal, formatNumber, formatPercent, label } from './format';
import { formatMapEvent } from './map-activity';
import { recordedDetailText, recordedTitleText, recordedText, template } from './recorded-copy';

function digits(value: number, precision: number): string {
  return formatDecimal(value, { minimumFractionDigits: precision, maximumFractionDigits: precision });
}

function scopeText(scope: Scope, model: Model): string {
  if (scope.kind === 'national') return t('nationally');
  if (scope.kind === 'region') return t('in {1}', model.regions[scope.id]);
  return t('in {1} selected mapxels', formatNumber(scope.ids.length));
}

export function policyActionText(action: Action, model: Model): string {
  if (locale.value === 'en') return describeAction(action, model);
  switch (action.type) {
    case 'tax':
      return t(action.tax === 'incomeTax' ? 'Set income tax to {1}' : 'Set business tax to {1}', formatPercent(action.rate));
    case 'spending':
      return t('Fund {1} at ₡{2} per resident / month', t(label(action.service)), digits(action.amount, 2));
    case 'minimumWage':
      return t('Set the minimum wage to ₡{1} per worker / month', digits(action.amount, 2));
    case 'subsidy':
      return t('Set {1} subsidy to ₡{2} per worker / month {3}',
        t(label(action.sector)), digits(action.amount, 2), scopeText(action.scope, model));
    case 'law': {
      const lawName = {
        cleanAir: 'the Clean Air Act',
        freeMovement: 'freedom of movement',
        publicAssembly: 'freedom of assembly',
        foodPriceControls: 'food price controls',
      }[action.law];
      return t(action.enabled ? 'Enact {1}' : 'Repeal {1}', t(lawName));
    }
    case 'invest': {
      const projectName = {
        transport: 'transport links', hospital: 'local hospitals',
        school: 'schools and training', stadium: 'community stadiums',
      }[action.project];
      return t('Invest ₡{1} in {2} {3}', formatNumber(action.amount), t(projectName), scopeText(action.scope, model));
    }
  }
}

export function policyErrorText(message: string): string {
  if (locale.value === 'en') return message;
  const limits = message.match(/^Value must be a finite number from ([^ ]+) to ([^ ]+)\.$/);
  if (limits) return t('Value must be a finite number from {1} to {2}.', formatDecimal(Number(limits[1])), formatDecimal(Number(limits[2])));
  const fields = message.match(/^Expected fields: (.+)\.$/);
  if (fields) return t('Expected fields: {1}.', fields[1]);
  return t(message);
}

const openingTitleTemplate = template('The granaries around {1}');
const openingBodyTemplate = template('Last season’s crop failed around {1}. The opening survey found {2} kg of grain across {3} km², or {4} kg per resident. A full month’s ration is {5} kg. January brought no precipitation. The root zone holds at most {6} mm of water, there is no snowpack and the standing crop still shows drought damage.');
const articleTemplates = [
  openingBodyTemplate,
  template('Food needs are {1}% met across the country. {2} is among the hardest hit. Local farm employment, transport access, and neighboring stocks explain why some communities are struggling more than others.'),
  template('Only {1}% of promised spending was funded this month. The treasury has exhausted its available cash and borrowing capacity. Health, schools, policing, and subsidies all receive less than their headline allocations.'),
];

export function articleTitle(article: Article, game: Game): string {
  if (locale.value === 'en') return article.headline;
  if (article.id.startsWith('news-')) {
    const decision = game.actionLog.find(entry => entry.causeId === article.causeIds[0]);
    if (decision) return policyActionText(decision.action, game.model);
  }
  if (article.voice === 'The Commonwealth Ledger · Grain correspondent') return recordedText(article.headline, [openingTitleTemplate]);
  return t(article.headline);
}

export function articleBody(article: Article): string {
  if (locale.value === 'en') return article.body;

  // Archived articles already store complete English sentences. Only translate known templates
  // and use the exact values captured at publication, including values absent from monthly history.
  const briefing = article.body.match(/^Approval stands at (\d+)%\. Employment is (\d+)%, and households hold an average ₡([\d.]+) in reserves per resident\. (.+?\.) (.+\.)$/);
  if (briefing) return t(
    'Approval stands at {1}. Employment is {2}, and households hold an average ₡{3} in reserves per resident. {4} {5}',
    formatPercent(Number(briefing[1]) / 100), formatPercent(Number(briefing[2]) / 100),
    digits(Number(briefing[3]), 1), t(briefing[4]), t(briefing[5]),
  );
  return recordedText(article.body, articleTemplates);
}

export function reportOpeningText(message: string): string {
  if (locale.value === 'en') return message;
  const opening = message.match(/^After (\d+) months and (\d+) government decisions, (\d+)% of residents approve of your administration\. (.+) There was no single national experience\.$/);
  return opening ? t(
    'After {1} months and {2} government decisions, {3} of residents approve of your administration. {4} There was no single national experience.',
    formatNumber(Number(opening[1])), formatNumber(Number(opening[2])), formatPercent(Number(opening[3]) / 100), t(opening[4]),
  ) : t(message);
}

export function reportMetricText(message: string): string {
  if (locale.value === 'en') return message;
  return message.split(' · ').map(part => {
    const metric = part.match(/^(\d+)% (.+)$/);
    return metric ? t('{1} ' + metric[2], formatPercent(Number(metric[1]) / 100)) : t(part);
  }).join(' · ');
}

export function causeTitle(cause: Cause, game: Game): string {
  if (locale.value === 'en') return cause.title;
  if (cause.rule === 'government') {
    const decision = game.actionLog.find(entry => entry.causeId === cause.id);
    if (decision) return policyActionText(decision.action, game.model);
  }
  if (cause.rule === 'opening.grain-inventory') return recordedText(cause.title, [openingTitleTemplate]);
  if (cause.event) return formatMapEvent(cause.event);
  return recordedTitleText(cause.title);
}

export function causeDetail(cause: Cause): string {
  if (locale.value === 'en') return cause.detail;
  if (cause.rule === 'opening.grain-inventory') return recordedText(cause.detail, [openingBodyTemplate]);
  return recordedDetailText(cause.detail);
}
