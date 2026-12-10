<script setup lang="ts">
import { t } from '../i18n';
import { computed } from 'vue';
import { summarize } from '../sim/math';
import { forecastBudget } from '../sim/policy';
import type { Game, Metric } from '../sim/types';
import { foodMassKg } from '../sim/units';
import { formatCompact, formatDecimal, formatMoney, formatNumber, formatPercent, formatRationCoverage } from '../ui/format';
import Sparkline from './Sparkline.vue';

const props = defineProps<{ game: Game }>();

const summary = computed(() => summarize(props.game.model));
const forecast = computed(() => forecastBudget(props.game.model));
const inhabited = computed(() => props.game.model.cells.filter(cell => cell.population > 0).length);
const agrarian = computed(() => props.game.model.society === 'agrarian');

interface Card {
  name: string;
  value: string;
  detail: string;
  metric?: Metric;
}

const cards = computed<Card[]>(() => [
  {
    name: 'PUBLIC APPROVAL',
    value: formatPercent(summary.value.approval),
    detail: t(summary.value.approval >= 0.5 ? 'A majority is with you' : 'Public confidence is fragile'),
    metric: 'approval',
  },
  {
    name: 'THE PEOPLE',
    value: formatCompact(summary.value.population),
    detail: t('{1} inhabited mapxels', formatNumber(inhabited.value)),
    metric: 'population',
  },
  {
    name: 'PUBLIC TREASURY',
    value: formatMoney(summary.value.treasury),
    detail: t('{1} projected / month', `${forecast.value.balance >= 0 ? '+' : ''}${formatMoney(forecast.value.balance)}`),
  },
  {
    name: 'HOUSEHOLD WELLBEING',
    value: formatPercent(summary.value.happiness),
    detail: t('{1} employment', formatPercent(summary.value.employment)),
    metric: 'happiness',
  },
  {
    name: 'FOOD NEEDS MET',
    value: formatRationCoverage(summary.value.foodSecurity),
    detail: t('{1}× food price index', formatDecimal(summary.value.price, { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
    metric: 'foodSecurity',
  },
]);
const grainCards = computed<Card[]>(() => {
  const { model } = props.game;
  const first = model.tick === 0;
  let harvested = 0, eaten = 0;
  for (const cell of model.cells) {
    harvested += foodMassKg(cell.foodMade);
    eaten += foodMassKg(cell.foodUsed);
  }
  const deaths = summary.value.starvationDeaths;
  return [
    { name: 'PEOPLE', value: formatNumber(summary.value.population), detail: t('{1} settlements', formatNumber(inhabited.value)), metric: 'population' },
    { name: 'GRAIN IN STORE', value: formatNumber(foodMassKg(summary.value.food)), detail: t('kg in local granaries') },
    { name: 'HARVEST', value: first ? '—' : formatNumber(harvested), detail: t('kg harvested this month') },
    { name: 'MEALS', value: first ? '—' : formatNumber(eaten), detail: t('kg eaten this month') },
    { name: 'HUNGER DEATHS', value: first ? '—' : deaths > 0 && deaths < 0.01 ? `<${formatDecimal(0.01)}` : formatDecimal(deaths, { maximumFractionDigits: 2 }), detail: t('people this month') },
  ];
});
</script>

<template>
  <section class="metrics" :aria-label="t('National indicators')">
    <div v-for="card in agrarian ? grainCards : cards" :key="card.name" class="metric">
      <span class="eyebrow">{{ t(card.name) }}</span>
      <div class="metric-main">
        <strong>{{ card.value }}</strong>
        <Sparkline v-if="card.metric" :game="game" :metric="card.metric" />
        <span v-else-if="!agrarian" class="currency-seal">₡</span>
      </div>
      <span class="metric-note">{{ card.detail }}</span>
    </div>
  </section>
</template>
