<script setup lang="ts">
import { t } from '../i18n';
import { computed, ref, watch } from 'vue';
import { grainRouteCapacityKg, grainRouteKey } from '../sim/grain-routes';
import { foodMassKg } from '../sim/units';
import type { Game } from '../sim/types';
import { formatDecimal } from '../ui/format';
import type { DeskTab, PolicyTab } from '../ui/view-types';
import CabinetPanel from './CabinetPanel.vue';
import LedgerPanel from './LedgerPanel.vue';
import TrendsPanel from './TrendsPanel.vue';
import RulesPanel from './RulesPanel.vue';

const props = defineProps<{
  game: Game;
  selected: Set<number>;
}>();

const emit = defineEmits<{
  preview: [input: unknown];
  error: [message: string];
  pauseEditing: [];
  causes: [ids: string[]];
  locate: [cell: number];
  exportData: [];
}>();

const tab = ref<DeskTab>('cabinet');
const policyTab = ref<PolicyTab>('budget');
const feedFilter = ref('all');
const tabs: readonly [DeskTab, string][] = [
  ['cabinet', 'The cabinet'],
  ['ledger', 'The daily ledger'],
  ['trends', 'National accounts'],
  ['rules', 'How the country works'],
];
watch(() => props.game.model.society, () => { tab.value = 'cabinet'; });
const page = ref(0);
const pageSize = 6;
watch(() => [props.game, props.selected], () => { page.value = 0; });
const shipments = computed(() => {
  const rows = new Map<string, { from: number; to: number; kg: number; paid: number; freight: number }>();
  for (const delivery of props.game.foodShipments) {
    if (props.selected.size && !props.selected.has(delivery.from) && !props.selected.has(delivery.to)) continue;
    const key = `${delivery.from}:${delivery.to}`;
    const row = rows.get(key) ?? { from: delivery.from, to: delivery.to, kg: 0, paid: 0, freight: 0 };
    row.kg += foodMassKg(delivery.amount);
    row.paid += delivery.paid ?? 0;
    row.freight += delivery.freightPaid ?? 0;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.kg - a.kg || a.from - b.from || a.to - b.to);
});
const visibleShipments = computed(() => shipments.value.slice(page.value * pageSize, (page.value + 1) * pageSize));
const quantity = (n: number) => n > 0 && n < 0.01 ? `<${formatDecimal(0.01)}` : formatDecimal(n, { maximumFractionDigits: 2 });
</script>

<template>
  <section v-if="game.model.society === 'agrarian'" id="grain-shipments" class="panel grain-ledger" aria-labelledby="shipments-heading">
    <h2 id="shipments-heading">{{ t("Grain shipments") }}</h2>
    <p v-if="game.model.tick === 0" class="muted">{{ t("The first deliveries will appear here after grain changes hands across settlements.") }}</p>
    <p v-else-if="!shipments.length" class="muted">{{ t(selected.size ? 'No grain shipments reached or left these settlements this month.' : 'No grain crossed between settlements this month.') }}</p>
    <template v-else>
      <p class="muted">{{ t("{1} this month. Select an origin or destination to inspect the people there.", [(t(selected.size ? 'Routes touching the selected area' : 'Routes across the country'))]) }}</p>
      <div class="table-scroll"><table>
        <thead><tr><th>{{ t("Origin") }}</th><th>{{ t("Destination") }}</th><th>{{ t("Grain delivered") }}</th><th>{{ t("Buyer paid") }}</th><th>{{ t("Of which freight") }}</th><th>{{ t("Link capacity") }}</th></tr></thead>
        <tbody>
          <tr v-for="row in visibleShipments" :key="`${row.from}:${row.to}`">
            <td><button class="text-button" @click="emit('locate', row.from)">{{ game.model.cells[row.from].name }} ↗</button></td>
            <td><button class="text-button" @click="emit('locate', row.to)">{{ game.model.cells[row.to].name }} ↗</button></td>
            <td>{{ t("{1} kg", [(quantity(row.kg))]) }}</td>
            <td>₡{{ quantity(row.paid) }}</td>
            <td>₡{{ quantity(row.freight) }}</td>
            <td>{{ t("{1} kg/month", [(quantity(grainRouteCapacityKg(game.model.grainRoutes?.[grainRouteKey(row.from, row.to)])))]) }}</td>
          </tr>
        </tbody>
      </table></div>
      <div v-if="shipments.length > pageSize" class="shipment-pages">
        <button class="outline" :disabled="page === 0" @click="page--">{{ t("Previous routes") }}</button>
        <span>{{ t("{1}–{2} of {3}", [(page * pageSize + 1), (Math.min((page + 1) * pageSize, shipments.length)), (shipments.length)]) }}</span>
        <button class="outline" :disabled="(page + 1) * pageSize >= shipments.length" @click="page++">{{ t("Next routes") }}</button>
      </div>
    </template>
  </section>
  <section v-else class="panel desk">
    <div class="desk-tabs" role="tablist" :aria-label="t('Government desk')">
      <button
        v-for="[id, name] in tabs"
        :key="id"
        :id="game.model.society === 'foundations' && id === 'cabinet' ? 'foundations-council-tab' : undefined"
        role="tab"
        :aria-selected="tab === id"
        :class="{ active: tab === id }"
        @focus="tab = id"
        @click="tab = id"
      >
        {{ t(game.model.society === 'foundations' && id === 'cabinet' ? 'The council' : name) }}<span v-if="id === 'ledger'" class="count">{{ game.articles.length }}</span>
      </button>
      <span v-if="game.model.society !== 'foundations'" class="desk-note">{{ t(tab === 'cabinet' ? 'Small decisions. Long consequences.' : 'Every number has a neighborhood.') }}</span>
    </div>

    <div class="desk-content" role="tabpanel">
      <CabinetPanel
        v-if="tab === 'cabinet'"
        :game="game"
        :selected="selected"
        :policy-tab="policyTab"
        @update:policy-tab="policyTab = $event"
        @preview="emit('preview', $event)"
        @error="emit('error', $event)"
        @pause-editing="emit('pauseEditing')"
      />
      <LedgerPanel
        v-else-if="tab === 'ledger'"
        :game="game"
        :feed-filter="feedFilter"
        @update:feed-filter="feedFilter = $event"
        @causes="emit('causes', $event)"
        @locate="emit('locate', $event)"
      />
      <TrendsPanel v-else-if="tab === 'trends'" :game="game" @export-data="emit('exportData')" />
      <RulesPanel v-else :model="game.model" />
    </div>
  </section>
</template>

<style scoped>
.grain-ledger { padding: 1.15rem 1.35rem; }
.grain-ledger p { margin: .4rem 0; }
.table-scroll { overflow-x: auto; }
.grain-ledger table { width: 100%; border-collapse: collapse; margin: .6rem 0; font-size: .79rem; text-align: left; }
.grain-ledger th, .grain-ledger td { padding: .5rem; border-bottom: 1px solid var(--line); }
.grain-ledger td:nth-child(n + 3) { font-variant-numeric: tabular-nums; white-space: nowrap; }
.shipment-pages { display: flex; align-items: center; gap: .75rem; font-size: .72rem; color: var(--muted); }
</style>
