<script setup lang="ts">
import { t } from '../i18n';
import { ref } from 'vue';
import type { Game } from '../sim/types';
import { formatMonth, formatMonthName, formatNumber } from '../ui/format';

defineProps<{
  game: Game;
  running: boolean;
  speed: number;
}>();

const emit = defineEmits<{
  advance: [];
  advanceMonths: [count: number];
  toggle: [];
  speed: [value: number];
}>();

const jump = ref<HTMLDetailsElement>();

function updateSpeed(event: Event): void {
  emit('speed', Number((event.target as HTMLSelectElement).value));
}

function closeJump(): void {
  if (!jump.value?.open) return;
  jump.value.open = false;
  jump.value.querySelector('summary')?.focus();
}

function jumpMonths(count: number): void {
  closeJump();
  emit('advanceMonths', count);
}
</script>

<template>
  <section class="atlas-clock" :aria-label="t('Time controls')">
    <div v-if="game.model.society === 'agrarian'" class="date">
      <strong>{{ t("{1} · Year {2}", formatMonthName(game.model.tick), Math.floor(game.model.tick / 12) + 1) }}</strong>
      <span>{{ t(game.model.tick === 1 ? '{1} month elapsed' : '{1} months elapsed', formatNumber(game.model.tick)) }}</span>
    </div>
    <div v-else class="date">
      <strong>{{ formatMonth(game.model.tick) }}</strong>
      <span>{{ t("{1} of {2} months served", [(Math.min(game.model.tick, game.model.mandate)), (game.model.mandate)]) }}</span>
    </div>
    <div class="clock-buttons">
      <select v-if="game.model.society !== 'agrarian'" id="speed" :aria-label="t('Simulation speed')" :value="speed" @change="updateSpeed">
        <option :value="1">1×</option>
        <option :value="3">3×</option>
        <option :value="8">8×</option>
      </select>
      <button
        id="play"
        :class="{ playing: running }"
        :disabled="game.ended"
        :aria-label="t(running ? 'Pause simulation' : 'Play simulation')"
        :aria-keyshortcuts="game.ended ? undefined : 'Space'"
        :title="t(running ? 'Pause (Space)' : 'Play (Space)')"
        @click="emit('toggle')"
      >
        <span :class="running ? 'pause-symbol' : 'play-symbol'" aria-hidden="true" />
      </button>
      <button id="advance" class="clock-advance" :disabled="game.ended" :aria-keyshortcuts="game.ended ? undefined : 'N'" :title="t('Next month (N)')" @click="emit('advance')">
        {{ t("Next month") }} <span aria-hidden="true">→</span>
      </button>
      <details v-if="game.model.society === 'agrarian'" ref="jump" class="time-jump" @keydown.esc.stop="closeJump">
        <summary :aria-label="t('Advance time')" :title="t('Advance a season or year')">···</summary>
        <div class="jump-options">
          <button :disabled="game.ended || running" @click="jumpMonths(3)">{{ t("Advance a season") }}</button>
          <button :disabled="game.ended || running" @click="jumpMonths(12)">{{ t("Advance a year") }}</button>
        </div>
      </details>
    </div>
  </section>
</template>

<style scoped>
.atlas-clock {
  --clock-control: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: .75rem;
  width: 100%;
  padding: .3rem .32rem .3rem .65rem;
  border: 1px solid var(--hud-edge);
  border-radius: 4px;
  background: linear-gradient(155deg, var(--hud-raised), var(--hud-base) 70%);
  box-shadow: var(--hud-shadow);
  color: var(--atlas-text);
}
.atlas-clock .date { min-width: max-content; text-align: left; font-variant-numeric: tabular-nums; }
.atlas-clock .date strong { font-family: Georgia, serif; font-size: 19px; line-height: 1; color: var(--atlas-text); }
.atlas-clock .date strong::first-letter { text-transform: uppercase; }
.atlas-clock .date span { margin-top: .2rem; font-size: 11px; line-height: 1.2; color: var(--atlas-muted); }
.clock-buttons { display: flex; align-items: center; gap: .25rem; }
.clock-buttons button, .time-jump summary, #speed {
  min-height: var(--clock-control);
  border: 1px solid var(--hud-edge);
  border-radius: 3px;
  background: var(--hud-raised);
  color: var(--atlas-text);
  font-size: 12px;
  line-height: 1.2;
}
.clock-buttons button:hover:not(:disabled), .time-jump summary:hover { background-color: #3d5040; }
.clock-buttons button:focus-visible, .time-jump summary:focus-visible, #speed:focus-visible { outline: 2px solid var(--hud-gold); outline-offset: -2px; }
#speed { min-width: 43px; padding: .25rem .25rem; color-scheme: dark; }
#play, .time-jump summary { width: var(--clock-control); display: grid; place-items: center; padding: 0; }
#play.playing { border-color: var(--hud-gold); color: var(--hud-gold); }
.play-symbol { border-block: 6px solid transparent; border-left: 9px solid currentColor; margin-left: 2px; }
.pause-symbol { width: 10px; height: 12px; border-inline: 3px solid currentColor; }
.clock-buttons .clock-advance {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: .4rem;
  padding: 0 .65rem;
  border-color: #fae7ad;
  background: linear-gradient(#f5dea2, var(--hud-gold));
  color: #242a1c;
  font-weight: 750;
  white-space: nowrap;
  box-shadow: inset 0 -2px #614b2928;
}
.clock-buttons .clock-advance:focus-visible { outline-color: #313e23; }
.time-jump { position: relative; }
.time-jump summary { list-style: none; font-size: 20px; font-weight: 750; line-height: 1; }
.time-jump summary::-webkit-details-marker { display: none; }
.time-jump[open] > summary { margin: 0; }
.jump-options {
  position: absolute;
  z-index: 4;
  right: 0;
  bottom: calc(100% + .45rem);
  display: grid;
  gap: 2px;
  min-width: 146px;
  padding: .25rem;
  border: 1px solid var(--hud-edge);
  border-radius: 4px;
  background: var(--hud-base);
  box-shadow: var(--hud-shadow);
}
.jump-options button { min-height: 39px; padding: .35rem .5rem; white-space: nowrap; text-align: left; }
@media (max-width: 350px) {
  .atlas-clock { gap: .3rem; padding-left: .4rem; }
  .atlas-clock .date { min-width: 0; }
  .atlas-clock .date strong { font-size: 17px; }
  .clock-buttons .clock-advance { gap: .25rem; padding-inline: .5rem; }
}
@media (orientation: landscape) and (max-height: 460px) { .atlas-clock { --clock-control: 34px; } }
</style>
