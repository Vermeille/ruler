import assert from 'node:assert/strict';
import { test } from 'node:test';
import fr from '../src/i18n/fr';
import { locale, setLocale, t } from '../src/i18n';
import type { Article } from '../src/sim/types';
import { formatDecimal, formatMonthName, formatNumber, formatRationCoverage } from '../src/ui/format';
import { articleBody } from '../src/ui/panel-text';

test('French messages preserve all English interpolation arguments', () => {
  const placeholders = (message: string) => (message.match(/\{\d+\}/g) ?? []).sort();
  for (const [source, french] of Object.entries(fr)) {
    assert.ok(french.trim(), source);
    assert.deepEqual(placeholders(french), placeholders(source), source);
  }
});

test('French display has English fallback and preserves ration thresholds', () => {
  setLocale('fr-CA');
  try {
    assert.equal(locale.value, 'fr');
    assert.equal(t('Next month'), 'Mois suivant');
    assert.equal(t('{1} · Year {2}', 'février', 1), 'février · An 1');
    assert.equal(t('Add {1} {2}', ['<grain>', 'kg']), 'Add <grain> kg');
    assert.equal(t('constructor'), 'constructor');
    assert.equal(formatNumber(12_345), '12\u202f345');
    assert.equal(formatDecimal(0.6, { minimumFractionDigits: 2 }), '0,60');
    assert.equal(formatMonthName(1), 'février');
    assert.equal(formatRationCoverage(0.99999), '>99,9\u00a0%');
    assert.equal(formatRationCoverage(0.00001), '<0,1\u00a0%');
    assert.equal(formatRationCoverage(1), '100\u00a0%');
    setLocale('unknown');
    assert.equal(locale.value, 'fr');
  } finally {
    setLocale('en');
  }
  assert.equal(t('Next month'), 'Next month');
  assert.equal(formatNumber(12_345), '12,345');
  assert.equal(formatRationCoverage(0.99999), '>99.9%');
});

test('French news uses recorded values and preserves unfamiliar archived prose', () => {
  const article: Article = {
    id: 'report-1-0', tick: 1, category: 'economy', headline: 'The politics of an empty plate',
    voice: 'Ada Moss · Economy correspondent', tone: 'bad', causeIds: [],
    body: 'Food needs are 75% met across the country. Alder Bay is among the hardest hit. Local farm employment, transport access, and neighboring stocks explain why some communities are struggling more than others.',
  };
  setLocale('fr');
  try {
    assert.match(articleBody(article), /75\u00a0%.*Alder Bay/);
    const archived = { ...article, body: 'Food needs are 75% met across the country. Alder Bay is among the hardest hit. Its ferry is out of service.' };
    assert.equal(articleBody(archived), archived.body);
  } finally {
    setLocale('en');
  }
});
