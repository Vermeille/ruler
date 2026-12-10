<script setup lang="ts">
import { languages, locale, setLocale, t } from '../i18n';
import { ref } from 'vue';
import type { Game } from '../sim/types';

defineProps<{
  game: Game;
  darkMode: boolean;
  fullscreenAvailable: boolean;
  fullscreen: boolean;
}>();

const emit = defineEmits<{
  toggleTheme: [];
  help: [];
  save: [];
  newCountry: [];
  map: [];
  toggleFullscreen: [];
}>();

const options = ref<HTMLDetailsElement>();

function closeOptions(): void {
  if (!options.value?.open) return;
  options.value.open = false;
  options.value.querySelector('summary')?.focus();
}

function useOption(action: 'toggleTheme' | 'help'): void {
  closeOptions();
  if (action === 'toggleTheme') emit('toggleTheme');
  else emit('help');
}

function changeLanguage(event: Event): void {
  setLocale((event.target as HTMLSelectElement).value);
}
</script>

<template>
  <header class="masthead">
    <div class="session-name">
      <button type="button" class="brand" :aria-label="t('Return to map')" @click="emit('map')">
        <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M16 5v22M7 27h18M16 19C3 19 4 8 4 8s10 0 12 11Zm0-6C16 4 25 4 25 4s2 9-9 9Zm0 11c0-9 12-11 12-11s0 11-12 11Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
        </svg>
        <span>Commonwealth</span>
      </button>
      <h1 v-if="game.model.society === 'agrarian'">{{ t("The grain country") }}</h1>
      <h1 v-else-if="game.model.society === 'foundations'">{{ t("Farms and markets") }}</h1>
      <h1 v-else>{{ t("A country in your hands.") }}</h1>
    </div>

    <div class="header-actions">
      <button v-if="fullscreenAvailable" type="button" class="outline session-fullscreen" aria-keyshortcuts="F"
        :aria-label="t(fullscreen ? 'Exit fullscreen' : 'Enter fullscreen')" :title="t(fullscreen ? 'Exit fullscreen (F)' : 'Enter fullscreen (F)')"
        @click="emit('toggleFullscreen')">{{ t(fullscreen ? 'Exit fullscreen' : 'Fullscreen') }}</button>
      <button id="save-menu" class="quiet" :aria-label="t('Save &amp; load')" @click="emit('save')">{{ t("Save") }}<span class="session-wide"> {{ t("& load") }}</span></button>
      <button id="new-country" class="outline" :aria-label="t('New country')" @click="emit('newCountry')"><span class="session-narrow">{{ t("New") }}</span><span class="session-wide">{{ t("New country") }}</span></button>
      <details ref="options" class="session-options" @keydown.esc.stop="closeOptions">
        <summary :aria-label="t('Session options')" :title="t('Session options')">···</summary>
        <div class="session-options-panel">
          <button id="help" class="quiet" @click="useOption('help')">{{ t("Field guide") }}</button>
          <button
            id="theme-toggle"
            class="quiet"
            :aria-pressed="darkMode"
            :aria-label="t(darkMode ? 'Switch to light mode' : 'Switch to dark mode')"
            @click="useOption('toggleTheme')"
          >
            {{ t(darkMode ? 'Light mode' : 'Dark mode') }}
          </button>
          <label class="session-language">
            <span>{{ t('Language') }}</span>
            <select :value="locale" @change="changeLanguage">
              <option v-for="language in languages" :key="language.code" :value="language.code" :lang="language.code">{{ language.name }}</option>
            </select>
          </label>
        </div>
      </details>
    </div>
  </header>
</template>

<style scoped>
.masthead { position: relative; z-index: 20; height: 52px; min-height: 0; padding: 0 clamp(8px, 1.65vw, 26px); flex-wrap: nowrap; gap: .4rem; border-color: var(--hud-border); background: linear-gradient(165deg, var(--hud-surface), var(--hud-bg) 70%); color: var(--hud-text); }
.session-name { display: flex; align-items: center; gap: .65rem; min-width: 0; }
.brand { flex-shrink: 0; background: transparent; padding: .15rem 0; color: var(--hud-accent); }
.brand > svg { width: 30px; height: 30px; color: var(--hud-accent); }
.brand > span { font-size: 21px; }
h1 { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-left: 1px solid var(--hud-border); padding-left: .65rem; font: 600 14px/1.2 system-ui, sans-serif; letter-spacing: 0; }
.header-actions { flex-shrink: 0; gap: .25rem; }
.header-actions button, .session-options summary { padding: .4rem .55rem; font-size: 12px; min-height: 36px; border: 1px solid var(--hud-border); background: #1d2b24; color: var(--hud-text); }
.header-actions button:hover, .session-options summary:hover { background-color: #384b3b; }
.brand:focus-visible, .header-actions button:focus-visible, .session-options summary:focus-visible { outline: 2px solid var(--hud-accent); outline-offset: -2px; }
.session-options { position: relative; }
.session-options summary { display: grid; place-items: center; list-style: none; min-width: 36px; font-size: 20px; font-weight: 750; line-height: 1; border-radius: 3px; }
.session-options summary::-webkit-details-marker { display: none; }
.session-options[open] > summary { margin: 0; }
.session-options-panel { position: absolute; z-index: 20; top: calc(100% + .35rem); right: 0; display: grid; gap: .2rem; min-width: 124px; padding: .25rem; background: var(--hud-bg); border: 1px solid var(--hud-border); border-radius: 3px; box-shadow: 0 5px 16px #0e201f70; }
.session-options-panel button { justify-self: stretch; text-align: left; }
.session-language { display: grid; gap: .25rem; padding: .3rem; font-size: 12px; }
.session-language select { width: 100%; min-height: 36px; border: 1px solid var(--hud-border); border-radius: 3px; background: var(--hud-surface); color: var(--hud-text); }
.session-language select:focus-visible { outline: 2px solid var(--hud-accent); outline-offset: -2px; }
.session-narrow { display: none; }
@media (max-width: 650px) {
  .brand > span, .session-wide, .session-fullscreen { display: none; }
  .session-narrow { display: inline; }
  .session-name { gap: .35rem; }
  h1 { padding-left: .45rem; }
  .header-actions button, .session-options summary { min-height: 38px; }
}
</style>
