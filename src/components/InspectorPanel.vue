<script setup lang="ts">
import { t } from '../i18n';
import { computed } from 'vue';
import { totalCouncilAccounts } from '../sim/foundations';
import { summarize } from '../sim/math';
import { SECTORS, type Game, type Sector } from '../sim/types';
import { formatDecimal, formatNumber, formatPercent, formatRationCoverage, label } from '../ui/format';
import { domesticMovementAt } from '../sim/population/selectors';
import { SECTOR_COLORS } from '../ui/map';
import { foodFlows, formatGrainMass } from '../ui/map-activity';
import { inspectTile, tileReadingText, type TileReading } from '../ui/tile-inspection';
import { causeTitle } from '../ui/panel-text';
import AgrarianInspector from './AgrarianInspector.vue';

const props = defineProps<{
  game: Game;
  selected: Set<number>;
}>();
const household = defineModel<number>('household');

const emit = defineEmits<{
  clear: [];
  causes: [ids: string[]];
  inspectRules: [];
  locate: [cell: number];
}>();

const ids = computed(() => [...props.selected]);
const summary = computed(() => summarize(props.game.model, ids.value.length ? ids.value : undefined));
const cell = computed(() => ids.value.length === 1 ? props.game.model.cells[ids.value[0]] : undefined);
const deliveries = computed(() => {
  const place = cell.value;
  return place ? foodFlows(props.game).filter(flow => flow.from === place.id || flow.to === place.id).slice(0, 5) : [];
});
const foundations = computed(() => props.game.model.society === 'foundations');
const domestic = computed(() => cell.value && domesticMovementAt(props.game.model, cell.value.id));
const cells = computed(() => ids.value.length
  ? ids.value.map(id => props.game.model.cells[id])
  : props.game.model.cells.filter(candidate => foundations.value ? candidate.biome !== 'water' : candidate.population > 0));
const fiscalFields = [
  ['taxablePayroll', 'Taxable wages', '₡/month', 2],
  ['incomeTaxCollected', 'Income tax received', '₡/month', 2],
  ['businessTaxCollected', 'Business tax received', '₡/month', 2],
  ['patrolHours', 'Police patrols paid for', 'hours/month', 2],
  ['theftAttempts', 'Attempted thefts', 'incidents/month', 0],
  ['theftsPrevented', 'Thefts prevented', 'incidents/month', 0],
] as const;
const readings = computed(() => {
  if (cell.value) return inspectTile(props.game, cell.value.id, domestic.value);
  if (!foundations.value) return [];
  const totals = totalCouncilAccounts(cells.value);
  const receipts: TileReading[] = fiscalFields.map(([field, label, unit, digits]) => ({
    label, unit, digits, sources: [], value: totals[field],
  }));
  receipts.push({
    label: 'Completed thefts', unit: 'incidents/month', digits: 0, sources: [],
    value: totals.theftAttempts - totals.theftsPrevented,
  });
  return [{ title: 'Taxes & patrols', readings: receipts }];
});
const latest = computed(() => props.game.causes
  .filter(cause => !ids.value.length || cause.cells.some(id => props.selected.has(id)))
  .slice(-1)[0]);

function sectorMean(key: Sector): number {
  return cells.value.reduce(
    (total, candidate) => total + candidate[key] * candidate.population,
    0,
  ) / Math.max(1, summary.value.population);
}

const work = computed(() => {
  if (!foundations.value) return SECTORS.map(sector => {
    const share = sectorMean(sector);
    return { sector, name: t(label(sector)), share, value: formatPercent(share) };
  });
  const counts = { agriculture: 0, services: 0 };
  for (const town of cells.value) {
    for (const group of props.game.model.populationGroups[town.id]) {
      if (group.lifeStage === 'adult' && group.employed && (group.occupation === 'agriculture' || group.occupation === 'services')) {
        counts[group.occupation] += group.count;
      }
    }
  }
  const workers = counts.agriculture + counts.services;
  return (['agriculture', 'services'] as const).map(sector => ({
    sector, name: t(sector === 'agriculture' ? 'Farmers' : 'Market workers'),
    share: workers ? counts[sector] / workers : 0,
    value: formatDecimal(counts[sector], { maximumFractionDigits: 1 }),
  }));
});

const title = computed(() => cell.value
  ? cell.value.name
  : ids.value.length
    ? t('{1} mapxels selected', formatNumber(ids.value.length))
    : t(foundations.value ? 'The whole country' : 'Many places. One country.'));

const description = computed(() => cell.value
  ? t('{1} · {2} · Mapxel {3}', props.game.model.regions[cell.value.region], t(label(cell.value.biome)), cell.value.id)
  : ids.value.length
    ? t('Conditions and accounts across your selected area.')
    : foundations.value ? t('Select a settlement to inspect its households and trace its monthly accounts.')
      : t('Click a mapxel to meet a neighborhood, or drag across the map to inspect a region.'));
</script>

<template>
  <AgrarianInspector v-if="game.model.society === 'agrarian'" v-model:household="household" :game="game" :selected="selected"
    @clear="emit('clear')" @inspect-rules="emit('inspectRules')" @causes="emit('causes', $event)" @locate="emit('locate', $event)" />
  <aside v-else class="panel inspector">
    <div class="inspector-head">
      <span class="eyebrow">{{ t(ids.length ? 'LOCAL INTELLIGENCE' : 'THE NATIONAL PICTURE') }}</span>
      <button v-if="ids.length" id="clear-selection" class="text-button" @click="emit('clear')">{{ t("Clear ×") }}</button>
      <span v-else class="tiny-seal">◎</span>
    </div>

    <h2>{{ title }}</h2>
    <p class="muted inspector-description">{{ description }}</p>
    <button class="text-button" @click="emit('inspectRules')">{{ t("Inspect simulation rules ↗") }}</button>

    <div class="selection-stat">
      <strong>{{ formatNumber(summary.population) }}</strong>
      <span>
        {{ t("residents") }}<span v-if="cell"> {{ t("· {1} children · {2} seniors", [(formatPercent(cell.children)), (formatPercent(cell.seniors))]) }}</span>
      </span>
    </div>

    <div class="inspector-grid">
      <div><span>{{ t("Approval") }}</span><strong>{{ formatPercent(summary.approval) }}</strong></div>
      <div><span>{{ t("Wellbeing") }}</span><strong>{{ formatPercent(summary.happiness) }}</strong></div>
      <div><span>{{ t("Reserves / person") }}</span><strong>₡{{ formatDecimal(summary.wealth, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }}</strong></div>
      <div><span>{{ t("Employment") }}</span><strong>{{ formatPercent(summary.employment) }}</strong></div>
      <div><span>{{ t("Food needs met") }}</span><strong>{{ formatRationCoverage(summary.foodSecurity) }}</strong></div>
      <div><span>{{ t("Starvation deaths / month") }}</span><strong>{{ formatNumber(summary.starvationDeaths) }}</strong></div>
      <div v-if="!foundations"><span>{{ t("Crime pressure") }}</span><strong>{{ formatPercent(summary.crime) }}</strong></div>
    </div>

    <div class="industry-heading"><span class="eyebrow">{{ t("HOW PEOPLE MAKE A LIVING") }}</span></div>
    <div class="industry-bar">
      <span
        v-for="{ sector, name, share, value } in work"
        :key="sector"
        :style="{ width: `${share * 100}%`, background: SECTOR_COLORS[sector] }"
        :title="`${name} · ${value}`"
      />
    </div>
    <div class="industry-key">
      <span v-for="{ sector, name, value } in work" :key="sector">
        <i :style="{ background: SECTOR_COLORS[sector] }" />{{ name }} <b>{{ value }}</b>
      </span>
    </div>

    <details v-for="section in readings" :key="section.title" class="local-details tile-readings" :data-evidence="section.title" :open="section.title === 'Taxes & patrols'">
      <summary>{{ tileReadingText(section) }}</summary>
      <p v-if="section.title === 'Taxes & patrols' && game.model.tick === 0" class="small muted">{{ t("The first tax receipts, patrol hours and theft reports arrive after one month.") }}</p>
      <p v-else-if="section.title === 'Taxes & patrols' && game.model.patrolReportKnown === false" class="small muted">{{ t("This archived month predates the council’s monthly returns. New accounts are recorded when the country advances.") }}</p>
      <dl v-else>
        <div v-for="row in section.readings" :key="row.label">
          <dt>{{ tileReadingText(row) }}</dt>
          <dd>
            <button v-if="row.sources.length" class="text-button" :aria-label="t('Last recorded causes for {1}', tileReadingText(row))" @click="emit('causes', row.sources)">
              {{ formatDecimal(row.value, { minimumFractionDigits: row.digits, maximumFractionDigits: row.digits }) }} {{ t(row.unit) }} ↗
            </button>
            <template v-else>{{ formatDecimal(row.value, { minimumFractionDigits: row.digits, maximumFractionDigits: row.digits }) }} {{ t(row.unit) }}</template>
          </dd>
        </div>
      </dl>
      <ul v-if="section.title === 'Harvest & trade' && cell && deliveries.length" class="local-routes" :aria-label="t('Largest local grain deliveries')">
        <li v-for="flow in deliveries" :key="`${flow.from}:${flow.to}`">
          <button v-if="flow.to === cell.id" class="text-button" @click="emit('locate', flow.from)">{{ t("From {1} ↗", [(game.model.cells[flow.from].name)]) }}</button>
          <button v-else class="text-button" @click="emit('locate', flow.to)">{{ t("To {1} ↗", [(game.model.cells[flow.to].name)]) }}</button>
          <span>{{ t("{1} delivered this month", [(formatGrainMass(flow.amount))]) }}</span>
        </li>
      </ul>
      <p v-if="section.title === 'Work & migration' && game.model.domesticMovesKnown === false" class="small muted">{{ t("This archived month predates domestic movement receipts.") }}</p>
      <ul v-if="section.title === 'Work & migration' && cell && domestic?.routes.length" class="local-routes" :aria-label="t('Domestic migration routes')">
        <li v-for="route in domestic.routes" :key="`${route.from}:${route.to}`">
          <button class="text-button" @click="emit('locate', route.from === cell.id ? route.to : route.from)">
            {{ t("{1} {2} · Mapxel {3} ↗", [(t(route.from === cell.id ? 'To' : 'From')), (game.model.cells[route.from === cell.id ? route.to : route.from].name), (route.from === cell.id ? route.to : route.from)]) }}
          </button>
          <span>{{ t("{1} people · ₡{2} transferred", [(formatDecimal(route.residents, { minimumFractionDigits: 2, maximumFractionDigits: 2 })), (formatDecimal(route.paid, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))]) }}<template v-if="route.due - route.paid > 0.005"> {{ t("of ₡{1} due", [(formatDecimal(route.due, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))]) }}</template></span>
        </li>
      </ul>
    </details>

    <details v-if="cell" class="local-details">
      <summary>{{ t("Resources & living conditions") }}</summary>
      <div class="inspector-grid">
        <div><span>{{ t("Fertility") }}</span><strong>{{ formatPercent(cell.fertility) }}</strong></div>
        <div><span>{{ t("Water stress") }}</span><strong>{{ formatPercent(cell.waterStress) }}</strong></div>
        <div v-if="!foundations"><span>{{ t("Minerals") }}</span><strong>{{ formatPercent(cell.minerals) }}</strong></div>
        <div><span>{{ t("Health") }}</span><strong>{{ formatPercent(cell.health) }}</strong></div>
        <div v-if="!foundations"><span>{{ t("Education") }}</span><strong>{{ formatPercent(cell.education) }}</strong></div>
        <div><span>{{ t("Transport") }}</span><strong>{{ formatPercent(cell.infrastructure) }}</strong></div>
        <div v-if="!foundations"><span>{{ t("Pollution") }}</span><strong>{{ formatPercent(cell.pollution) }}</strong></div>
        <div v-if="!foundations"><span>{{ t("Sports interest") }}</span><strong>{{ formatPercent(cell.sportsInterest) }}</strong></div>
      </div>
    </details>

    <div v-if="latest || !foundations" class="field-note">
      <span class="eyebrow">{{ t(latest ? 'A RECENT CONSEQUENCE' : 'YOUR FIRST FIELD NOTE') }}</span>
      <p>{{ latest ? causeTitle(latest, game) : t('A prosperous neighbor can be an opportunity, a trading partner, or a source of resentment. Geography matters.') }}</p>
      <button v-if="latest" class="text-button" @click="emit('causes', [latest.id])">{{ t("Follow the story") }} <span>↗</span></button>
      <span v-else class="muted">{{ t("The country evolves one month at a time.") }}</span>
    </div>
  </aside>
</template>

<style scoped>
.tile-readings dl { margin: .65rem 0; }
.tile-readings dl > div { display: flex; justify-content: space-between; gap: .65rem; padding: .18rem 0; }
.tile-readings dt, .tile-readings dd { margin: 0; font-size: .75rem; }
.tile-readings dd { font-variant-numeric: tabular-nums; white-space: nowrap; }
.tile-readings dd button { font: inherit; }
.local-routes { list-style: none; padding: 0; margin: .5rem 0; font-size: .75rem; }
.local-routes li { margin: .35rem 0; }
.local-routes button, .local-routes span { display: block; font: inherit; text-align: left; }
</style>
