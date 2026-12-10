<script setup lang="ts">
import { t } from '../../i18n';
import { ref } from 'vue';
import { deserialize, MAX_SAVE_BYTES, serialize } from '../../sim/save';
import type { Game } from '../../sim/types';
import { download } from '../../ui/download';
import BaseModal from './BaseModal.vue';

const props = defineProps<{ game: Game }>();
const emit = defineEmits<{ close: []; restore: [game: Game] }>();
const error = ref('');

function exportSave(): void {
  download(`commonwealth-month-${props.game.model.tick}.json`, serialize(props.game));
}

async function importSave(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;

  try {
    if (file.size > MAX_SAVE_BYTES) throw new Error(t('Save files must be smaller than {1} MB.', MAX_SAVE_BYTES / 1_000_000));
    emit('restore', deserialize(await file.text()));
  } catch (cause) {
    error.value = t((cause as Error).message);
  }
}
</script>

<template>
  <BaseModal :title="t('Keep your country close.')" @close="emit('close')">
    <p>{{ t("Progress autosaves in this browser. Export a file to back up your mandate or continue on another device.") }}</p>
    <div class="save-options">
      <button id="export-save" class="primary" @click="exportSave">{{ t("Export save ↓") }}</button>
      <label class="outline upload">{{ t("Import a save") }}<input id="import-save" type="file" accept="application/json,.json" @change="importSave" /></label>
    </div>
    <p class="small muted">{{ t("Importing replaces the current country after the file has passed validation. Export first if you want to keep both.") }}</p>
    <p id="import-error" role="alert">{{ error }}</p>
  </BaseModal>
</template>
