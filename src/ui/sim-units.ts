import { locale, t } from '../i18n';
import type { Observation } from '../sim/types';
import { isMutableMapxelField, mapxelFieldSpec } from '../sim/map-fields';
import { populationStateFieldSpec } from '../sim/population/fields';
import { foodMassKg, foodPrice, millimetres, personMonths, staplePricePerKg, waterVolumeOnMapxel } from '../sim/units';
import { formatDecimal } from './format';

export const waterFieldNames = {
  precipitationMm: 'Precipitation', snowpackMm: 'Snowpack', soilWaterMm: 'Root-zone water',
  evaporationMm: 'Evapotranspiration', runoffMm: 'Surface runoff',
} as const;

export function formatWaterTransfer(depth: number): string {
  const volume = waterVolumeOnMapxel(millimetres(depth));
  return `${formatDecimal(depth, { maximumFractionDigits: 2 })} mm (${formatDecimal(volume, { maximumFractionDigits: 1 })} m³)`;
}

export function observationLabel(read: Pick<Observation, 'field' | 'label'>): string {
  if ((read.field === 'price' || read.field === 'scarcityPrice') && read.label.includes('18 kg')) return t('Staple price');
  return t(read.label.replace(/\s*\((?:18 kg baskets|crowns(?:\/person(?:\/month)?)?|share|mm|°C)\)$/, ''));
}

function fixed(value: number, digits: number): string {
  if (locale.value === 'en') return value.toFixed(digits);
  return formatDecimal(value, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
}

function percent(value: number, digits: number): string {
  if (locale.value === 'en') return `${(value * 100).toFixed(digits)}%`;
  return formatDecimal(value, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
}

export function formatSimValue(field: Observation['field'], v: number): string {
  switch (field) {
    case 'food': case 'foodMade': case 'foodUsed': case 'foodTraded':
      return t(field === 'food' ? '{1} kg' : '{1} kg/month', formatDecimal(foodMassKg(personMonths(v)), { maximumFractionDigits: 1 }));
    case 'price': case 'scarcityPrice': case 'previousGrainQuote': return t('₡{1}/kg', fixed(staplePricePerKg(foodPrice(v)), 3));
    case 'cash': return t('₡{1}', fixed(v, 2));
    case 'grainStockKgPerPerson': return t('{1} kg/person', fixed(v, 2));
    case 'grainEatenKgPerPerson': case 'grainFromOwnStockKgPerPerson': case 'grainSoldKgPerPerson': return t('{1} kg/person/month', fixed(v, 2));
    case 'grainInventoryCostPerPerson': case 'wealth': case 'usualReserves': return t('₡{1}/person', fixed(v, 2));
    case 'grainAskPerKg': case 'priorGrainAskPerKg': return t('₡{1}/kg', fixed(v, 4));
    case 'priorGrainMarginPerPerson': return t('₡{1}/person/month', fixed(v, 3));
    case 'grainReceiptsPerPerson': case 'grainSpendingPerPerson': case 'grainCostOfSalesPerPerson':
    case 'freightEarningsPerPerson': case 'grainMealsCostPerPerson': case 'income': return t('₡{1}/person/month', fixed(v, 2));
    case 'grainRequestKg': return t('{1} kg', fixed(v, 2));
    case 'grainSalesMargin': case 'taxablePayroll': case 'incomeTaxCollected': case 'businessTaxCollected':
    case 'output': return t('₡{1}/month', fixed(v, 2));
    case 'farmReturnPerWorker': case 'carrierReturnPerWorker': return t('₡{1}/worker/month', fixed(v, 2));
    case 'missedRationDays': return t('{1} ration-days', fixed(v, 1));
    case 'patrolHours': return t('{1} patrol hours/month', fixed(v, 2));
    case 'theftAttempts': case 'theftsPrevented': return t('{1} incidents/month', formatDecimal(v, { maximumFractionDigits: 2 }));
    case 'starvationDeaths': return t('{1} people/month', fixed(v, 1));
    case 'population': case 'count': return t('{1} people', fixed(v, 1));
    case 'materials': return `${fixed(v, 1)} t`;
    case 'airTemperatureC': return `${fixed(v, 1)} °C`;
    case 'soilWaterMm': case 'snowpackMm': return t('{1} mm', fixed(v, 1));
    case 'precipitationMm': case 'evaporationMm': case 'runoffMm': return t('{1} mm/month', fixed(v, 1));
    case 'employed': return v ? t('Employed') : t('Unemployed');
    case 'age': return t('{1} years', fixed(v, 1));
    default: return percent(v, 1);
  }
}

/** Comparable per-proposal readings. An intensive value such as a price is never summed across towns. */
export function formatRuleOutput(key: string, value: number): string {
  const [kind, field, part] = key.split('.');
  if (key === 'grain.delivered') return t('{1} kg', formatDecimal(value, { maximumFractionDigits: 2 }));
  if (kind === 'water') return formatWaterTransfer(value);
  if (kind === 'delta' && isMutableMapxelField(field)) {
    if (mapxelFieldSpec(field)?.max === 1) return t('{1} pp', fixed(100 * value, 2));
    return formatSimValue(field, value);
  }
  if (kind === 'population') {
    if (field !== 'state') return formatSimValue('count', value);
    if (populationStateFieldSpec(part)?.max === 1) return t('{1} pp', fixed(100 * value, 2));
    return formatSimValue(part as Observation['field'], value);
  }
  if (kind === 'event') return t('{1} event', formatDecimal(value));
  if (kind === 'trade' && part === 'price') return field === 'food' ? formatSimValue('price', value) : t('₡{1}/t', fixed(value, 2));
  if (kind === 'budget' && field === 'funding') return percent(value, 1);
  return formatSimValue(field === 'food' || field === 'materials' ? field : 'cash', value);
}
