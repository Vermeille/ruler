<script setup lang="ts">
import { t } from '../../i18n';
import { computed } from 'vue';
import { mandateReport } from '../../sim/narrative';
import type { Game } from '../../sim/types';
import { download } from '../../ui/download';
import { formatMoney, formatMonth, formatNumber, formatPercent } from '../../ui/format';
import { articleBody, articleTitle, causeDetail, causeTitle, reportMetricText, reportOpeningText } from '../../ui/panel-text';
import { harvestReport } from '../../ui/harvest-report';
import { totalCouncilAccounts } from '../../sim/foundations';
import BaseModal from './BaseModal.vue';

const props = defineProps<{ game: Game }>();
const emit = defineEmits<{ close: []; newCountry: [] }>();
const report = computed(() => mandateReport(props.game));
const districtRecord = computed(() => harvestReport(props.game));
const fieldRecord = computed(() => {
  const months = props.game.history.flatMap(month => month.grain ? [month.grain] : []);
  const deaths = props.game.history.reduce((sum, month) => sum + month.summary.starvationDeaths, 0);
  const sum = (field: keyof typeof months[number]) => formatNumber(months.reduce((total, month) => total + month[field], 0));
  return [
    t('From {1} to {2} residents over {3} months.', formatNumber(props.game.initial.population), formatNumber(props.game.history.at(-1)!.summary.population), formatNumber(props.game.model.tick)),
    t('The fields yielded {1} kg. Residents ate {2} kg, falling {3} kg short of their combined rations.', sum('harvestedKg'), sum('eatenKg'), sum('missedKg')),
    t('Grain carriers delivered {1} kg across neighboring links. A load traveling two links counts once on each.', sum('carriedKg')),
    t('The census recorded {1} births and {2} deaths from hunger.', sum('births'), formatNumber(deaths)),
  ];
});
const councilRecord = computed(() => {
  const months = props.game.history.flatMap(month => month.council ?? []);
  if (!months.length) return '';
  const accounts = totalCouncilAccounts(months);
  return t(
    'Over {1} recorded months, residents paid ₡{2} in income tax and businesses paid ₡{3}. The council funded {4} officer-hours. Of {5} attempted thefts, officers prevented {6}.',
    formatNumber(months.length), formatNumber(accounts.incomeTaxCollected), formatNumber(accounts.businessTaxCollected),
    formatNumber(accounts.patrolHours), formatNumber(accounts.theftAttempts), formatNumber(accounts.theftsPrevented),
  );
});

function formatChange(value: number, unit: string): string {
  if (unit === 'percent') return formatPercent(value);
  if (unit === 'money') return formatMoney(value);
  return formatNumber(value);
}

function reportMarkdown(): string {
  const value = report.value;
  const game = props.game;
  const sections = [
    `# ${t(value.title)}`,
    t(value.verdict),
    reportOpeningText(value.opening),
    ...value.voices.map(voice => `## ${t(voice.who)}\n\n${t(voice.text)}\n\n${reportMetricText(voice.metric)}`),
    `## ${t('National record')}`,
    value.changes.map(change => `- ${t(change.label)}: ${formatChange(change.before, change.unit)} → ${formatChange(change.after, change.unit)}`).join('\n'),
    `## ${t('The long threads')}`,
    ...value.chains.map(chain => {
      const causes = chain.causes.map(cause =>
        `- ${formatMonth(cause.tick)}: ${causeTitle(cause, game)}. ${causeDetail(cause)} [${t('{1}; parents: {2}', cause.id, cause.parents.join(', '))}]`
      );
      return `### ${t(chain.title)}\n\n${causes.join('\n')}`;
    }),
    `## ${t('Dispatches')}`,
    ...value.moments.map(article => `### ${formatMonth(article.tick)}: ${articleTitle(article, game)}\n\n${articleBody(article)}`),
    t(value.closing),
  ];
  return sections.join('\n\n') + '\n';
}

function exportReport(): void {
  const district = districtRecord.value.length ? `\n## ${t('The Lean Season')}\n\n${districtRecord.value.join('\n\n')}\n` : '';
  const council = councilRecord.value ? `\n## ${t('Taxes and patrols')}\n\n${councilRecord.value}\n` : '';
  download('commonwealth-mandate.md', reportMarkdown() + council + district, 'text/markdown');
}
</script>

<template>
  <BaseModal v-if="game.model.society === 'agrarian'" :title="t('The harvest record')" @close="emit('close')">
    <p v-for="line in fieldRecord" :key="line">{{ line }}</p>
    <div class="modal-actions">
      <button class="outline" @click="download('commonwealth-harvest.md', fieldRecord.join('\n\n'), 'text/markdown')">{{ t("Export the record") }}</button>
      <button class="primary" @click="emit('newCountry')">{{ t("A new country →") }}</button>
    </div>
  </BaseModal>
  <BaseModal v-else :title="t(report.title)" wide @close="emit('close')">
    <div class="report-intro">
      <span class="eyebrow">{{ t("{1} — {2} · THE MANDATE IN RETROSPECT", [(formatMonth(0)), (formatMonth(game.model.tick))]) }}</span>
      <h3>{{ t(report.verdict) }}</h3>
      <p>{{ reportOpeningText(report.opening) }}</p>
    </div>

    <section v-if="districtRecord.length" :aria-label="t('District harvest record')">
      <h3>{{ t("The Lean Season") }}</h3>
      <p v-for="line in districtRecord" :key="line">{{ line }}</p>
    </section>
    <div class="report-voices">
      <blockquote v-for="voice in report.voices" :key="voice.who">
        <span class="eyebrow">{{ t(voice.who) }}</span>
        <p>{{ t(voice.text) }}</p>
        <cite>{{ reportMetricText(voice.metric) }}</cite>
      </blockquote>
    </div>

    <section v-if="councilRecord" :aria-label="t('Council accounts')">
      <h3>{{ t("Taxes and patrols") }}</h3><p>{{ councilRecord }}</p>
    </section>
    <h3>{{ t("The record you leave") }}</h3>
    <div class="report-changes">
      <div v-for="change in report.changes" :key="change.label">
        <span>{{ t(change.label) }}</span>
        <strong>{{ formatChange(change.before, change.unit) }} <span>→</span> {{ formatChange(change.after, change.unit) }}</strong>
      </div>
    </div>

    <template v-if="report.chains.length">
      <h3>{{ t("The long threads") }}</h3>
      <details v-for="chain in report.chains" :key="chain.title" class="report-chain">
        <summary>{{ t(chain.title) }}</summary>
        <ol class="causal-chain">
          <li v-for="cause in chain.causes.slice(-3)" :key="cause.id">
            <div class="cause-meta">{{ formatMonth(cause.tick) }} <span>· {{ cause.rule === 'government' ? t('Your decision') : cause.rule }}</span></div>
            <h3>{{ causeTitle(cause, game) }}</h3><p>{{ causeDetail(cause) }}</p>
          </li>
        </ol>
      </details>
    </template>

    <h3>{{ t("What made the papers") }}</h3>
    <template v-if="report.moments.length">
      <div v-for="article in report.moments" :key="article.id" class="report-moment">
        <span class="eyebrow">{{ formatMonth(article.tick) }} · {{ t(article.category) }}</span>
        <h4>{{ articleTitle(article, game) }}</h4><p>{{ articleBody(article) }}</p>
      </div>
    </template>
    <p v-else>{{ t("The mandate passed without a major dispatch. The quieter changes live in the national accounts.") }}</p>

    <p class="small muted">{{ t(report.closing) }}</p>
    <div class="modal-actions">
      <button id="download-report" class="outline" @click="exportReport">{{ t("Export the mandate ↓") }}</button>
      <button id="next-country" class="primary" @click="emit('newCountry')">{{ t("A new country →") }}</button>
    </div>
  </BaseModal>
</template>
