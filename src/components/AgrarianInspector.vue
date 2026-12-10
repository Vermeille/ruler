<script setup lang="ts">
import { t } from '../i18n';
import { computed, watch } from 'vue';
import { isCultivator, isGrainCarrier } from '../sim/grain-accounts';
import { arableAreaHa } from '../sim/rules/farms';
import type { Game, PopulationGroup } from '../sim/types';
import { foodMassKg, staplePricePerKg, MONTHLY_STAPLE_KG } from '../sim/units';
import { formatDecimal, formatNumber, formatRationCoverage, label } from '../ui/format';
import { inspectTile, tileReadingText } from '../ui/tile-inspection';

const props = defineProps<{ game: Game; selected: Set<number> }>();
const emit = defineEmits<{ clear: []; inspectRules: []; causes: [ids: string[]]; locate: [cell: number] }>();
const cells = computed(() => props.selected.size
  ? [...props.selected].map(id => props.game.model.cells[id])
  : props.game.model.cells.filter(cell => cell.biome !== 'water'));
const cell = computed(() => props.selected.size === 1 ? cells.value[0] : undefined);
const localGroups = computed(() => cell.value ? props.game.model.populationGroups[cell.value.id] : []);
const chosenId = defineModel<number>('household');
watch([() => props.game.model.seed, () => cell.value?.id], () => {
  if (chosenId.value === undefined) chosenId.value = (localGroups.value.find(isCultivator) ?? localGroups.value[0])?.id;
}, { immediate: true });
const household = computed(() => localGroups.value.find(group => group.id === chosenId.value));
const family = computed(() => {
  const chosen = household.value;
  if (!chosen) return undefined;
  const totals = { adult: 0, child: 0, senior: 0, grain: 0, cash: 0 };
  for (const group of localGroups.value) {
    if (group.archetype !== chosen.archetype) continue;
    totals[group.lifeStage] += group.count;
    totals.grain += group.count * (group.grainStockKgPerPerson ?? 0);
    totals.cash += group.count * group.wealth;
  }
  return totals;
});
const readings = computed(() => cell.value ? inspectTile(props.game, cell.value.id) : []);
const settled = computed(() => props.game.model.tick > 0);
const amount = (value: number | undefined, digits = 1) => value === undefined ? '—'
  : value > 0 && value < 10 ** -digits ? `<${formatDecimal(10 ** -digits, { maximumFractionDigits: digits })}`
    : formatDecimal(value, { maximumFractionDigits: digits });

const census = computed(() => {
  let population = 0, children = 0, farmers = 0, carriers = 0, arable = 0, grain = 0, deaths = 0;
  for (const town of cells.value) {
    grain += foodMassKg(town.food);
    arable += arableAreaHa(town, props.game.model.society);
    deaths += town.starvationDeaths;
    for (const group of props.game.model.populationGroups[town.id]) {
      population += group.count;
      if (group.lifeStage === 'child') children += group.count;
      if (isCultivator(group)) farmers += group.count;
      if (isGrainCarrier(group)) carriers += group.count;
    }
  }
  return { population, children, farmers, carriers, arable, grain, deaths };
});

const fields = computed(() => {
  const places = cells.value.filter(town => town.population > 0 && arableAreaHa(town, props.game.model.society) > 0)
    .sort((a, b) => a.soilWaterMm - b.soilWaterMm || a.id - b.id);
  if (!places.length) return [];
  const dry = places[0], wet = places[places.length - 1];
  return dry.id === wet.id ? [dry] : [dry, wet];
});

function occupation(group: PopulationGroup): string {
  if (isCultivator(group)) return t('Grower');
  if (isGrainCarrier(group)) return t('Grain carrier');
  return group.lifeStage === 'adult' ? t('Adult without a trade') : t(label(group.lifeStage));
}
</script>

<template>
  <aside class="panel inspector" :aria-label="t('Field inspector')">
    <div class="inspector-head">
      <span class="eyebrow">{{ t(cell ? 'FIELD RECORD' : selected.size ? 'SELECTED AREA' : 'COUNTRY RECORD') }}</span>
      <button v-if="selected.size" id="clear-selection" class="text-button" @click="emit('clear')">{{ t("Clear ×") }}</button>
    </div>
    <h2>{{ cell?.name ?? (selected.size ? t('{1} tiles selected', formatNumber(selected.size)) : t('The whole country')) }}</h2>
    <p v-if="cell" class="muted inspector-description">{{ t("{1} · {2} · Tile {3}", [(game.model.regions[cell.region]), (t(label(cell.biome))), (cell.id)]) }}</p>
    <button class="text-button" @click="emit('inspectRules')">{{ t("Inspect simulation rules ↗") }}</button>

    <dl class="field-facts">
      <div><dt>{{ t("Residents") }}</dt><dd>{{ formatNumber(census.population) }}</dd></div>
      <div><dt>{{ t("Children") }}</dt><dd>{{ t("{1} people", [(amount(census.children))]) }}</dd></div>
      <div><dt>{{ t("Arable land") }}</dt><dd>{{ t("{1} ha", [(amount(census.arable))]) }}</dd></div>
      <div><dt>{{ t("Growers") }}</dt><dd>{{ t("{1} people", [(amount(census.farmers))]) }}</dd></div>
      <div><dt>{{ t("Grain carriers") }}</dt><dd>{{ t("{1} people", [(amount(census.carriers))]) }}</dd></div>
      <div><dt>{{ t("Grain in store") }}</dt><dd>{{ t("{1} kg", [(amount(census.grain))]) }}</dd></div>
      <div v-if="settled"><dt>{{ t("Hunger deaths") }}</dt><dd>{{ t("{1} people/month", [(amount(census.deaths, 2))]) }}</dd></div>
    </dl>

    <section v-if="!cell && fields.length" class="local-details" :aria-label="t('Compare fields')">
      <h3>{{ t("Compare fields") }}</h3>
      <p class="small muted">{{ t("Inspect a settlement at either end of this area’s soil-water range.") }}</p>
      <button v-for="field in fields" :key="field.id" class="field-link text-button" @click="emit('locate', field.id)">
        <span>{{ field.name }} ↗</span><span>{{ t("{1} mm", [(amount(field.soilWaterMm))]) }}</span>
      </button>
    </section>

    <section v-if="cell && (localGroups.length || chosenId !== undefined)" class="local-details" aria-labelledby="household-heading">
      <h3 id="household-heading">{{ t("Households") }}</h3>
      <p v-if="!household && chosenId !== undefined" class="small muted">{{ t("Group #{1} is no longer recorded in this settlement.", [(chosenId)]) }}</p>
      <label v-if="localGroups.length" for="household-group">{{ t("Household group") }}
        <select id="household-group" :value="household?.id ?? ''" @change="chosenId = Number(($event.target as HTMLSelectElement).value)">
          <option v-if="!household" value="" disabled>{{ t("Choose a group") }}</option>
          <option v-for="group in localGroups" :key="group.id" :value="group.id">{{ occupation(group) }} · #{{ group.id }}</option>
        </select>
      </label>
      <p v-if="household" class="small muted">{{ t("{1} residents · average age {2} years", [(amount(household.count)), (amount(household.age))]) }}</p>
      <dl v-if="household" class="field-facts">
        <div><dt>{{ t("Money on hand") }}</dt><dd>{{ t("{1} ₡/person", [(amount(household.wealth, 2))]) }}</dd></div>
        <div><dt>{{ t("Grain on hand") }}</dt><dd>{{ t("{1} kg/person", [(amount(household.grainStockKgPerPerson))]) }}</dd></div>
        <div v-if="(household.grainStockKgPerPerson ?? 0) > 0 || household.grainSoldKgPerPerson"><dt>{{ t("Seller’s asking price") }}</dt><dd>{{ t("{1} ₡/kg", [(amount(household.grainAskPerKg || staplePricePerKg(cell.price), 4))]) }}</dd></div>
        <template v-if="settled">
          <div><dt>{{ t("Grain eaten") }}</dt><dd>{{ t("{1} / {2} kg/person", [(amount(household.grainEatenKgPerPerson, 2)), (MONTHLY_STAPLE_KG)]) }}</dd></div>
          <div><dt>{{ t("Eaten from own stock") }}</dt><dd>{{ t("{1} kg/person", [(amount(household.grainFromOwnStockKgPerPerson, 2))]) }}</dd></div>
          <div v-if="household.missedRationDays"><dt>{{ t("Accumulated ration deficit") }}</dt><dd>{{ t("{1} days", [(amount(household.missedRationDays, 1))]) }}</dd></div>
          <div><dt>{{ t("Spent on grain") }}</dt><dd>{{ t("{1} ₡/person", [(amount(household.grainSpendingPerPerson, 2))]) }}</dd></div>
          <div><dt>{{ t("Grain sold") }}</dt><dd>{{ t("{1} kg/person", [(amount(household.grainSoldKgPerPerson, 2))]) }}</dd></div>
          <div><dt>{{ t("Grain sale receipts") }}</dt><dd>{{ t("{1} ₡/person", [(amount(household.grainReceiptsPerPerson, 2))]) }}</dd></div>
          <div v-if="isGrainCarrier(household) || household.freightEarningsPerPerson"><dt>{{ t("Freight pay") }}</dt><dd>{{ t("{1} ₡/person", [(amount(household.freightEarningsPerPerson, 2))]) }}</dd></div>
        </template>
      </dl>
      <p v-if="household" class="small muted">{{ t(settled ? 'Meals, purchases and sales cover the last month.' : 'The first meal and purchase records arrive after one month.') }}</p>
      <details v-if="household && family" class="family-provisions">
        <summary>{{ t("Who shares provisions?") }}</summary>
        <p class="small muted">{{ t("Adults share grain or food money with dependants of the same household type in this settlement.") }}</p>
        <dl class="field-facts">
          <div><dt>{{ t("Adults") }}</dt><dd>{{ t("{1} people", [(amount(family.adult))]) }}</dd></div>
          <div><dt>{{ t("Children") }}</dt><dd>{{ t("{1} people", [(amount(family.child))]) }}</dd></div>
          <div><dt>{{ t("Elders") }}</dt><dd>{{ t("{1} people", [(amount(family.senior))]) }}</dd></div>
          <div><dt>{{ t("Combined grain") }}</dt><dd>{{ t("{1} kg", [(amount(family.grain))]) }}</dd></div>
          <div><dt>{{ t("Combined savings") }}</dt><dd>₡{{ amount(family.cash, 2) }}</dd></div>
        </dl>
      </details>
    </section>

    <details v-for="section in readings" :key="section.title" class="local-details" :data-evidence="section.title" :open="section.title === 'Land & water'">
      <summary>{{ tileReadingText(section) }}</summary>
      <dl class="field-facts">
        <div v-if="section.title === 'Harvest & trade' && settled && cell && cell.population > 0"><dt>{{ t("Food needs met") }}</dt><dd>{{ formatRationCoverage(cell.foodSecurity) }}</dd></div>
        <div v-for="row in section.readings" :key="row.label">
          <dt>{{ tileReadingText(row) }}</dt>
          <dd><button v-if="row.sources.length" class="text-button" :aria-label="t('Last recorded causes for {1}', tileReadingText(row))" @click="emit('causes', row.sources)">{{ amount(row.value, row.digits) }} {{ t(row.unit) }} ↗</button>
            <template v-else>{{ amount(row.value, row.digits) }} {{ t(row.unit) }}</template></dd>
        </div>
      </dl>
    </details>
  </aside>
</template>

<style scoped>
.field-facts { margin: .7rem 0; font-size: .76rem; font-variant-numeric: tabular-nums; }
.field-facts > div, .field-link { display: flex; justify-content: space-between; gap: .6rem; padding: .18rem 0; }
.field-facts dd { margin: 0; text-align: right; }
.field-facts button { font: inherit; text-align: right; }
.field-link { width: 100%; padding: .4rem 0; text-align: left; }
.local-details h3 { margin: .5rem 0; }
.local-details label { margin: .5rem 0; }
.family-provisions { margin-top: .5rem; }
</style>
