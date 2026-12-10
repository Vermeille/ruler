<script setup lang="ts">
import { t } from '../../i18n';
import { computed } from 'vue';
import { traceCauses } from '../../sim/narrative';
import type { Game } from '../../sim/types';
import { formatSimValue, observationLabel } from '../../ui/sim-units';
import { causeDetail, causeTitle } from '../../ui/panel-text';
import { formatMonth } from '../../ui/format';
import BaseModal from './BaseModal.vue';

const props = defineProps<{ game: Game; ids: string[] }>();
defineEmits<{ close: []; inspectRules: [id: string] }>();

const chain = computed(() => traceCauses(props.game, props.ids, 60));
</script>

<template>
  <BaseModal :title="t('Follow the consequences')" wide @close="$emit('close')">
    <p>{{ t("Recorded contributing factors, ordered from earlier causes to later effects. This trace is selective: it shows significant recorded changes, and does not prove that any one factor alone caused an outcome.") }}</p>
    <ol v-if="chain.length" class="causal-chain">
      <li v-for="cause in chain" :key="cause.id">
        <div class="cause-meta">{{ formatMonth(cause.tick) }} <span>· {{ cause.rule === 'government' ? t('Your decision') : cause.rule }}</span></div>
        <h3>{{ causeTitle(cause, game) }}</h3>
        <p>{{ causeDetail(cause) }}</p>
        <details v-if="cause.observations.length">
          <summary>{{ t("Observed inputs ({1})", [(cause.observations.length)]) }}</summary>
          <dl>
            <div v-for="observation in cause.observations.slice(0, 12)" :key="`${observation.label}-${observation.cell}`">
              <dt>{{ observationLabel(observation) }}<template v-if="observation.cell !== undefined"> · #{{ observation.cell }}</template></dt>
              <dd>{{ formatSimValue(observation.field, observation.value) }}</dd>
            </div>
          </dl>
        </details>
        <small class="muted">{{ t("Record {1}{2}", [(cause.id), (cause.parents.length ? t(' · linked to {1}', cause.parents.join(', ')) : t(' · no earlier recorded contributor'))]) }}</small>
        <button class="text-button" @click="$emit('inspectRules', cause.id)">{{ t("Open causal graph ↗") }}</button>
      </li>
    </ol>
    <p v-else>{{ t("No contributing changes have been recorded yet.") }}</p>
  </BaseModal>
</template>
