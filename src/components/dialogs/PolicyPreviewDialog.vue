<script setup lang="ts">
import { t } from '../../i18n';
import type { Action, Model } from '../../sim/types';
import { policyActionText } from '../../ui/panel-text';
import { formatMoney } from '../../ui/format';
import type { PolicyPreviewData } from '../../ui/view-types';
import BaseModal from './BaseModal.vue';

defineProps<{ preview: PolicyPreviewData; model: Model }>();
const emit = defineEmits<{ close: []; enact: [actions: Action[]] }>();
</script>

<template>
  <BaseModal :title="t('A decision, before it becomes a story.')" @close="emit('close')">
    <p>{{ t("These measures take effect immediately. Economic and social responses unfold as the months pass.") }}</p>
    <ul class="preview-list"><li v-for="(action, index) in preview.actions" :key="index">{{ policyActionText(action, model) }}</li></ul>
    <div class="preview-cost">
      <span>{{ t("Estimated monthly balance change") }}<strong :class="preview.monthlyChange < 0 ? 'negative' : 'positive'">{{ preview.monthlyChange >= 0 ? '+' : '' }}{{ formatMoney(preview.monthlyChange) }}</strong></span>
      <span>{{ t("One-time treasury cost") }}<strong>{{ formatMoney(preview.upfront) }}</strong></span>
    </div>
    <p v-for="warning in preview.warnings" :key="warning" class="warning-note">{{ t(warning) }}</p>
    <p class="small muted">{{ t("This is an estimate at current output and employment. Secondary effects can change the eventual cost.") }}</p>
    <div class="modal-actions">
      <button class="outline" @click="emit('close')">{{ t("Keep considering") }}</button>
      <button class="primary" @click="emit('enact', preview.actions)">{{ t(preview.actions.length > 1 ? 'Enact measures →' : 'Enact measure →') }}</button>
    </div>
  </BaseModal>
</template>
