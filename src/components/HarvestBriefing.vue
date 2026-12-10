<script setup lang="ts">
import { t } from '../i18n';
import { computed } from 'vue';
import type { Action, Game } from '../sim/types';
import { harvestPolicy, OPENING_GRAIN_KG_PER_PERSON, OPENING_SOIL_WATER_MM, type HarvestDistrict } from '../sim/harvest-mandate';
import { foodMassKg, MAPXEL_AREA_KM2, MONTHLY_STAPLE_KG } from '../sim/units';
import { formatDecimal, formatMonth, formatNumber, formatRationCoverage } from '../ui/format';

const props = defineProps<{ game: Game; district: HarvestDistrict }>();
const emit = defineEmits<{ preview: [action: Action]; locate: [ids: number[]] }>();
const town = computed(() => props.game.model.cells[props.district.town].name);
const month = computed(() => props.game.history[props.game.history.length - 1].harvest!);
const reserves = computed(() => month.value.population ? formatDecimal(month.value.storedKg / month.value.population, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—');
const supplier = computed(() => props.game.model.cells[props.district.marketRoad[props.district.marketRoad.length - 1]].name);
const comparison = computed(() => {
  const least = month.value.leastFed;
  if (!least || least.fraction >= 1 - 1e-10) return [];
  const model = props.game.model;
  const peers = model.neighbors[least.cell].filter(id => props.district.cells.includes(id) && model.cells[id].population > 0);
  if (!peers.length) return [];
  const best = peers.reduce((a, b) => model.cells[a].foodSecurity >= model.cells[b].foodSecurity ? a : b);
  return [least.cell, best].map(id => ({
    place: model.cells[id],
    delivered: props.game.foodShipments.reduce((sum, shipment) => sum + (shipment.to === id ? foodMassKg(shipment.amount) : 0), 0),
  }));
});
</script>

<template>
  <section class="harvest-brief" aria-labelledby="harvest-heading">
    <div>
      <p class="eyebrow">{{ t("The Lean Season · {1}", [(formatMonth(game.model.tick))]) }}</p>
      <h2 id="harvest-heading">{{ t("Grain for {1}", [(town)]) }}</h2>
      <p v-if="game.model.tick === 0">{{ t("Drought left {1} kg of grain per resident across {2} km² and at most {3} mm of water in the root zone. The standing crop is damaged. A month’s ration takes {4} kg. Will you bring grain up the market road or pay farmers to grow more?", [(OPENING_GRAIN_KG_PER_PERSON), (district.cells.length * MAPXEL_AREA_KM2), (OPENING_SOIL_WATER_MM), (MONTHLY_STAPLE_KG)]) }}</p>
      <p v-else>{{ t("Granaries hold") }} <strong>{{ t("{1} kg per resident.", [(reserves)]) }}</strong> {{ t("This month the district harvested {1} kg and received {2} kg from outside. Residents ate {3} of the {4} kg they needed.", [(formatNumber(month.harvestedKg)), (formatNumber(month.importedKg)), (formatNumber(month.eatenKg)), (formatNumber(month.requiredKg))]) }}</p>
      <button class="text-button" @click="emit('locate', district.cells)">{{ t("Show the grain district on the map ↗") }}</button>
      <button v-if="month.leastFed && month.leastFed.fraction < 1 - 1e-10" class="text-button"
        @click="emit('locate', [month.leastFed.cell])">{{ t("Inspect the lowest ration · {1} ({2}) ↗", [(game.model.cells[month.leastFed.cell].name), (formatRationCoverage(month.leastFed.fraction))]) }}</button>
    </div>
    <details v-if="comparison.length" class="harvest-responses">
      <summary>{{ t("Compare neighboring rations") }}</summary>
      <table class="ration-comparison">
        <caption>{{ t("The lowest ration and its best-fed district neighbor this month") }}</caption>
        <thead><tr><th>{{ t("Place") }}</th><th>{{ t("Harvest") }}</th><th>{{ t("Deliveries in") }}</th><th>{{ t("Ration met") }}</th></tr></thead>
        <tbody><tr v-for="{ place, delivered } in comparison" :key="place.id">
          <th scope="row"><button class="text-button" @click="emit('locate', [place.id])">{{ t("{1} · Mapxel {2}", [(place.name), (place.id)]) }}</button></th>
          <td>{{ t("{1} kg", [(formatNumber(foodMassKg(place.foodMade)))]) }}</td><td>{{ t("{1} kg", [(formatNumber(delivered))]) }}</td><td>{{ formatRationCoverage(place.foodSecurity) }}</td>
        </tr></tbody>
      </table>
    </details>
    <details v-if="!game.ended" class="harvest-responses">
      <summary>{{ t("Cabinet responses") }}</summary>
      <p><template v-if="district.marketRoad.length > 1">{{ t("The {1} km road connects {2} to grain at {3}. Repairs take one capital payment.", [((district.marketRoad.length - 1) * Math.sqrt(MAPXEL_AREA_KM2)), (town), (supplier)]) }} </template>{{ t("A farm grant pays every month and can attract workers as they retrain.") }}</p>
      <button v-if="district.marketRoad.length > 1" class="outline" @click="emit('preview', harvestPolicy(game.model, district, 'road'))">{{ t("Preview market road repairs") }}</button>
      <button class="outline" @click="emit('preview', harvestPolicy(game.model, district, 'grant'))">{{ t("Preview district farm grant") }}</button>
    </details>
  </section>
</template>

<style scoped>
.harvest-brief { padding: .8rem 1rem; margin: .85rem 0; border-left: 3px solid #a87d45; background: var(--surface, transparent); }
.harvest-brief p { margin: .35rem 0; }
.harvest-brief h2 { margin: .15rem 0; }
.harvest-brief .text-button, .harvest-responses button { margin-right: .9rem; }
.harvest-responses { margin-top: .55rem; }
.harvest-responses summary { width: fit-content; cursor: pointer; font-weight: 650; }
.harvest-responses button { margin-top: .35rem; }
.ration-comparison { text-align: left; width: min(100%, 42rem); margin: .5rem 0; border-collapse: collapse; font-size: .85rem; font-variant-numeric: tabular-nums; }
.ration-comparison caption { text-align: left; }
.ration-comparison th, .ration-comparison td { padding: .3rem .3rem .3rem 0; }
.ration-comparison th button { text-align: left; margin: 0; }
</style>
