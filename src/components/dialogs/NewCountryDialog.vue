<script setup lang="ts">
import { t } from '../../i18n';
import { ref, watch } from 'vue';
import { serialize } from '../../sim/save';
import type { Game } from '../../sim/types';
import type { MandateKind } from '../../sim/harvest-mandate';
import { download } from '../../ui/download';
import BaseModal from './BaseModal.vue';

const props = defineProps<{ game: Game; preset?: MandateKind }>();
const emit = defineEmits<{ close: []; create: [seed: string, kind: MandateKind] }>();
const sandboxSeed = `alder-${Math.floor(Math.random() * 10000)}`;
const seeds: Record<MandateKind, string> = { agrarian: 'alder-42', foundations: 'alder-42', 'lean-season': 'red-fennel', sandbox: sandboxSeed };
const kind = ref<MandateKind>(props.preset ?? 'agrarian');
const seed = ref(seeds[kind.value]);
watch(kind, (next, previous) => {
  if (seed.value === seeds[previous]) seed.value = seeds[next];
});

function backup(): void {
  download(`commonwealth-month-${props.game.model.tick}.json`, serialize(props.game));
}
</script>

<template>
  <BaseModal :title="t('Choose a mandate')" @close="emit('close')">
    <form id="new-form" @submit.prevent="emit('create', seed, kind)">
      <label>{{ t("Mandate") }}<select v-model="kind"><option value="agrarian">{{ t("The grain country · twenty years") }}</option><option value="foundations">{{ t("Farms and markets · one year") }}</option><option value="lean-season">{{ t("The Lean Season · one year") }}</option><option value="sandbox">{{ t("Open country · four years") }}</option></select></label>
      <p v-if="kind === 'agrarian'">{{ t("Follow a generation of growers and their neighbors. Inspect the soil, follow each harvest to the table and watch the routes that repeated trade creates.") }}</p>
      <p v-else-if="kind === 'foundations'">{{ t("Govern a country of farmers and market workers. Set taxes on earnings and businesses, fund patrols, and inspect what households keep.") }}</p>
      <p v-else-if="kind === 'lean-season'">{{ t("A market town and its neighboring farms are down to a week’s grain. You have a year to feed the district and rebuild its reserves.") }}</p>
      <p v-else>{{ t("Govern a larger economy with industry, public services and a full cabinet.") }}</p>
      <label>{{ t("Country seed") }}<input v-model="seed" name="seed" maxlength="100" required /></label>
      <p class="small muted">{{ t("Replay a seed to try different decisions in the same country.") }}</p>
      <p class="small muted">{{ t("Starting a country replaces the current autosave. Export it first if you want to return.") }}</p>
      <div class="modal-actions">
        <button id="backup-first" type="button" class="outline" @click="backup">{{ t("Export current country") }}</button>
        <button class="primary">{{ t("Begin a new mandate →") }}</button>
      </div>
    </form>
  </BaseModal>
</template>
