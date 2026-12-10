<script setup lang="ts">
import { t } from '../../i18n';
import BaseModal from './BaseModal.vue';
import type { Game } from '../../sim/types';
defineProps<{ game: Game }>();
defineEmits<{ close: [] }>();
</script>

<template>
  <BaseModal :title="t('Your field guide')" @close="$emit('close')">
    <p><strong>{{ t("Keyboard.") }}</strong> {{ t("Focus the atlas to pan with WASD or the arrow keys, zoom with + or −, and reset the camera with 0. Press N for the next month, Space to play or pause, Escape to close a panel, or F for fullscreen.") }}</p>
    <template v-if="game.model.society === 'agrarian'">
      <p class="lead">{{ t("Follow a generation of growers and grain carriers.") }}</p>
      <ol class="guide">
        <li>{{ t("Drag the atlas to pan. Select a field to read its soil water and arable hectares. Advance a month to see the harvest.") }}</li>
        <li>{{ t("Pick a household group. Its residents eat from their reserves and spend crowns when they need more. A full monthly ration is 18 kg per person.") }}</li>
        <li>{{ t("Open Grain routes to follow deliveries. A load crosses one 2 km link at a time. Repeated deliveries increase the track’s carrying capacity.") }}</li>
        <li>{{ t("Open the rule inspector from a field to examine the calculation for that place and month.") }}</li>
      </ol>
    </template>
    <template v-else>
    <p class="lead">{{ t("You have {1} months to govern.", [(game.model.mandate)]) }}</p>
    <ol class="guide">
      <li><strong>{{ t("Read the country.") }}</strong> {{ t("Drag to pan, select a mapxel, or use the region menu. Shift-drag selects an area. Shift-click adds or removes a mapxel. Change map layers to compare conditions.") }}</li>
      <li><strong>{{ t("Make a decision.") }}</strong> {{ t("Adjust taxes, fund patrols or help farmers. Review the cost, then enact the measure.") }}</li>
      <li><strong>{{ t("Give it time.") }}</strong> {{ t("Advance one month or press play. Effects are gradual. Editing a policy pauses the clock.") }}</li>
      <li><strong>{{ t("Listen to the stories.") }}</strong> {{ t("Read the Ledger and follow recorded causes. A popular industry can draw workers away from something the country still needs.") }}</li>
      <li><strong>{{ t("Face the public memory.") }}</strong> {{ t("At the end of your mandate, read the account from different communities and export it.") }}</li>
    </ol>
    <div class="field-note"><strong>{{ t("A first experiment") }}</strong><p v-if="game.model.society === 'foundations'">{{ t("Select a town. Change the police budget and advance one month. Its patrol hours show what the treasury actually paid for. Follow what happened to thefts and to residents’ feeling of safety.") }}</p><p v-else>{{ t("Try a farm grant in one region. Watch its harvest and follow grain deliveries to neighboring towns.") }}</p></div>
    <p class="small muted">{{ t("₡ is the fictional crown. One turn is one month; each mapxel covers about 4 km². Crime, health, and similar measures are abstract indices. World seeds reproduce the same starting conditions and random draws. No AI or API key is needed.") }}</p>
    </template>
  </BaseModal>
</template>
