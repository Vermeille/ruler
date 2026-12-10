import { locale } from '../i18n';

export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, character => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

export function formatNumber(value: number): string {
  return formatDecimal(Math.round(value));
}

export function formatDecimal(value: number, options?: Intl.NumberFormatOptions): string {
  return value.toLocaleString(locale.value === 'fr' ? 'fr-FR' : 'en-US', options);
}

export function formatCompact(value: number): string {
  if (locale.value === 'fr') {
    return formatDecimal(value, { notation: 'compact', maximumFractionDigits: 2 });
  }
  const absolute = Math.abs(value);
  if (absolute >= 1e6) return `${(value / 1e6).toFixed(2)}m`;
  if (absolute >= 1e3) return `${(value / 1e3).toFixed(1)}k`;
  return value.toFixed(0);
}

export function formatMoney(value: number): string {
  const sign = value < 0 ? '−' : '';
  if (locale.value === 'fr') return `${sign}${formatCompact(Math.abs(value))}\u00a0₡`;
  return `${sign}₡${formatCompact(Math.abs(value))}`;
}

export function formatPercent(value: number): string {
  if (locale.value === 'fr') return formatDecimal(value, { style: 'percent' });
  return `${(value * 100).toFixed(0)}%`;
}

/** A rounded figure must not turn a partial ration into a full one. */
export function formatRationCoverage(fraction: number): string {
  if (fraction >= 1) return formatPercent(1);
  if (fraction <= 0) return formatPercent(0);
  const percent = (fraction * 100).toFixed(1);
  const digits = { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 } as const;
  if (percent === '100.0') return '>' + formatDecimal(0.999, digits);
  if (percent === '0.0') return '<' + formatDecimal(0.001, digits);
  return formatDecimal(Number(percent) / 100, digits);
}

export function formatMonth(tick: number): string {
  return new Date(Date.UTC(2032, tick, 1)).toLocaleDateString(locale.value === 'fr' ? 'fr-FR' : 'en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatMonthName(tick: number): string {
  if (locale.value === 'en') return formatMonth(tick).split(' ')[0];
  return new Date(Date.UTC(2032, tick, 1)).toLocaleDateString('fr-FR', { month: 'long', timeZone: 'UTC' });
}

export function label(value: string): string {
  return value[0].toUpperCase() + value.slice(1);
}
