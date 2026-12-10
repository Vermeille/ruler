<script setup lang="ts">
import { t } from './i18n';
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import AppHeader from './components/AppHeader.vue';
import GovernmentDesk from './components/GovernmentDesk.vue';
import InspectorPanel from './components/InspectorPanel.vue';
import MapPanel from './components/MapPanel.vue';
import MetricsStrip from './components/MetricsStrip.vue';
import HarvestBriefing from './components/HarvestBriefing.vue';
import SimulationControls from './components/SimulationControls.vue';
import CauseDialog from './components/dialogs/CauseDialog.vue';
import HelpDialog from './components/dialogs/HelpDialog.vue';
import NewCountryDialog from './components/dialogs/NewCountryDialog.vue';
import PolicyPreviewDialog from './components/dialogs/PolicyPreviewDialog.vue';
import ReportDialog from './components/dialogs/ReportDialog.vue';
import SaveDialog from './components/dialogs/SaveDialog.vue';
import { useGame } from './composables/useGame';
import { enact, previewActions } from './sim/policy';
import type { Action, Game } from './sim/types';
import type { MandateKind } from './sim/harvest-mandate';
import type { AtlasSection } from './ui/atlas-month';
import { download } from './ui/download';
import { formatPercent } from './ui/format';
import { policyErrorText } from './ui/panel-text';
import type { PolicyPreviewData } from './ui/view-types';

type ModalState =
  | { kind: 'help' }
  | { kind: 'save' }
  | { kind: 'new'; preset?: MandateKind }
  | { kind: 'report' }
  | { kind: 'causes'; ids: string[] }
  | { kind: 'preview'; preview: PolicyPreviewData }
  | null;

type CommandPanel = 'place' | 'record' | 'government' | 'briefing';

const notification = shallowRef<{ message: string; args: string[]; error: boolean }>();
// Modal payloads can contain simulation Actions. Keep them raw so the
// simulation's structuredClone-based validation never receives Vue proxies.
const modal = shallowRef<ModalState>(null);
const RuleWorkbench = defineAsyncComponent(() => import('./dev/DevApp.vue'));
const inspecting = shallowRef<{ cell?: number; cause?: string }>();
let toastTimer: ReturnType<typeof setTimeout> | undefined;

function toast(message: string, error = false, ...args: string[]): void {
  notification.value = { message, error, args };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { notification.value = undefined; }, 6000);
}

const {
  game,
  selected,
  layers,
  zoom,
  roads,
  running,
  speed,
  atlasMonth,
  saveFailed,
  darkMode,
  ready,
  applyTheme,
  setSelection,
  showDistrict,
  clearSelection,
  save,
  pause,
  advance,
  advanceMonths,
  toggleRunning,
  setSpeed,
  replaceGame,
  newGame,
  initialize,
} = useGame({ error: (message, ...args) => toast(message, true, ...args) });

const selectedCell = computed(() => selected.value.size === 1 ? selected.value.values().next().value : undefined);
const selectedHousehold = ref<number>();
const commandPanel = ref<CommandPanel>();
const panelClose = ref<HTMLButtonElement>();
const panelBody = ref<HTMLElement>();
const commandBar = ref<HTMLElement>();
const fullscreenAvailable = document.fullscreenEnabled;
const fullscreen = ref(Boolean(document.fullscreenElement));
const countryScope = new Set<number>();
const governmentLabel = computed(() => {
  if (game.value.model.society === 'agrarian') return 'Grain shipments';
  if (game.value.model.society === 'foundations') return 'Council budget';
  return 'Government desk';
});
const panelTitle = computed(() => {
  switch (commandPanel.value) {
    case 'place': return 'Place inspector';
    case 'record': return 'Country record';
    case 'government': return governmentLabel.value;
    case 'briefing': return 'The Lean Season briefing';
  }
});
watch([() => game.value.model.seed, selectedCell], () => { selectedHousehold.value = undefined; }, { flush: 'sync' });
watch(commandPanel, () => { if (panelBody.value) panelBody.value.scrollTop = 0; }, { flush: 'post' });

function openModal(next: NonNullable<ModalState>): void {
  pause();
  modal.value = next;
}

function closeModal(): void {
  modal.value = null;
}

function openWorkbench(cause?: string): void {
  pause();
  const record = cause ? game.value.causes.find(entry => entry.id === cause) : undefined;
  inspecting.value = { cell: selectedCell.value ?? record?.cells[0], cause };
  closeModal();
  window.scrollTo(0, 0);
}

function advanceOneMonth(): void {
  pause();
  advance();
}

function preview(input: unknown): void {
  try {
    openModal({ kind: 'preview', preview: previewActions(game.value, input) });
  } catch (error) {
    toast((error as Error).message, true);
  }
}

function enactPreview(actions: Action[]): void {
  try {
    game.value = enact(game.value, actions);
    void save();
    closeModal();
    toast('Policy enacted. Advance a month to see the first effects.');
  } catch (error) {
    toast((error as Error).message, true);
  }
}

function restoreGame(next: Game): void {
  replaceGame(next);
  commandPanel.value = next.scenario && !next.ended ? 'briefing' : undefined;
  closeModal();
  toast('Your country is restored.');
}

function createCountry(seed: string, kind: MandateKind): void {
  try {
    newGame(seed, kind);
    commandPanel.value = kind === 'lean-season' ? 'briefing' : undefined;
    closeModal();
    toast(kind === 'agrarian' ? 'The grain country is ready.' : 'Welcome to your new mandate.');
  } catch (error) {
    toast((error as Error).message, true);
  }
}

async function locateDistrict(ids: number[]): Promise<void> {
  showDistrict(ids);
  commandPanel.value = 'place';
  await focusMap();
}

async function focusMap(): Promise<void> {
  await nextTick();
  document.getElementById('map')?.focus({ preventScroll: true });
}

async function closePanel(): Promise<void> {
  const previous = commandPanel.value;
  commandPanel.value = undefined;
  await nextTick();
  const control = commandBar.value?.querySelector<HTMLButtonElement>(`[data-panel="${previous}"]`);
  if (control) control.focus({ preventScroll: true });
  else await focusMap();
}

async function returnToAtlas(): Promise<void> {
  commandPanel.value = undefined;
  await focusMap();
}

function syncFullscreen(): void {
  fullscreen.value = Boolean(document.fullscreenElement);
}

async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    toast('Fullscreen is unavailable in this window.', true);
  }
}

async function togglePanel(panel: CommandPanel): Promise<void> {
  if (commandPanel.value === panel) return closePanel();
  commandPanel.value = panel;
  await nextTick();
  panelClose.value?.focus({ preventScroll: true });
}

function selectOnMap(ids: number[], additive: boolean): void {
  setSelection(ids, additive);
  commandPanel.value = selected.value.size ? 'place' : undefined;
}

function previewDistrictAction(action: Action): void {
  if ('scope' in action && action.scope.kind === 'cells') showDistrict(action.scope.ids);
  preview(action);
}

async function locate(cell: number): Promise<void> {
  setSelection([cell]);
  commandPanel.value = 'place';
  await focusMap();
}

async function closeInspector(): Promise<void> {
  clearSelection();
  await returnToAtlas();
}

async function inspectAtlasCell(cell: number, section: AtlasSection): Promise<void> {
  pause();
  setSelection([cell]);
  commandPanel.value = 'place';
  await nextTick();
  const pane = panelBody.value;
  if (!pane) return;
  const evidence = [...pane.querySelectorAll<HTMLDetailsElement>('details[data-evidence]')]
    .find(details => details.dataset.evidence === section);
  if (evidence) evidence.open = true;
  const target = evidence?.querySelector('summary') ?? pane.querySelector('h2');
  if (!target) return;
  if (target.tagName === 'H2') target.tabIndex = -1;
  target.focus({ preventScroll: true });
  const paneBounds = pane.getBoundingClientRect();
  const targetBounds = (evidence ?? target).getBoundingClientRect();
  if (targetBounds.top < paneBounds.top || targetBounds.bottom > paneBounds.bottom) {
    pane.scrollTop += targetBounds.top - paneBounds.top - 12;
  }
}

function exportAccounts(): void {
  const keys = Object.keys(game.value.initial) as (keyof Game['initial'])[];
  const rows = game.value.history.map(entry =>
    [entry.tick, ...keys.map(key => entry.summary[key])].join(','),
  );
  download(
    'commonwealth-accounts.csv',
    ['month,' + keys.join(','), ...rows].join('\n'),
    'text/csv',
  );
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || modal.value || inspecting.value) return;
  if (event.key === 'Escape' && commandPanel.value) {
    event.preventDefault();
    void closePanel();
    return;
  }
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target instanceof HTMLElement ? event.target : undefined;
  if (target?.isContentEditable || target?.closest('input, textarea, select')) return;
  const key = event.key.toLowerCase();
  if (key === 'n') {
    event.preventDefault();
    advanceOneMonth();
  } else if (key === 'f' && fullscreenAvailable) {
    event.preventDefault();
    void toggleFullscreen();
  } else if (event.code === 'Space' && !target?.closest('button, a, summary') && !panelBody.value?.contains(target ?? null)) {
    event.preventDefault();
    toggleRunning();
  }
}

function handleVisibility(): void {
  if (document.hidden && running.value) pause();
}

// Run synchronously with the Game assignment. During autosave restoration
// `ready` is still false, so an already-finished save does not reopen the
// report. Live transitions to an ended mandate still open it immediately.
watch(game, (next, previous) => {
  if (ready.value && next.ended && !previous?.ended) {
    openModal({ kind: 'report' });
  }
}, { flush: 'sync' });

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  document.addEventListener('visibilitychange', handleVisibility);
  document.addEventListener('fullscreenchange', syncFullscreen);
  void initialize().then(() => {
    if (game.value.scenario && !game.value.ended) commandPanel.value = 'briefing';
  });
});

onBeforeUnmount(() => {
  clearTimeout(toastTimer);
  window.removeEventListener('keydown', handleKeydown);
  document.removeEventListener('visibilitychange', handleVisibility);
  document.removeEventListener('fullscreenchange', syncFullscreen);
});
</script>

<template>
  <main v-if="!ready"><h1>{{ t("Opening the Commonwealth…") }}</h1></main>
  <RuleWorkbench v-else-if="inspecting" :initial-game="game" :initial-cell="inspecting.cell" :initial-group="selectedHousehold"
    :initial-cause="inspecting.cause" @return-to-map="inspecting = undefined" />

  <div v-else class="game-session">
    <AppHeader
      :game="game"
      :dark-mode="darkMode"
      :fullscreen-available="fullscreenAvailable"
      :fullscreen="fullscreen"
      @toggle-theme="applyTheme(!darkMode)"
      @help="openModal({ kind: 'help' })"
      @save="openModal({ kind: 'save' })"
      @new-country="openModal({ kind: 'new' })"
      @map="returnToAtlas"
      @toggle-fullscreen="toggleFullscreen"
    />

    <main class="game-shell" :aria-label="t('Country atlas')">
      <div class="atlas-stage" :class="{ 'has-overlay': commandPanel }">
        <MapPanel
          :game="game"
          :month="atlasMonth"
          :selected="selected"
          :layers="layers"
          :zoom="zoom"
          :roads="roads"
          :dark-mode="darkMode"
          @select="selectOnMap"
          @inspect="inspectAtlasCell"
          @update:layers="layers = $event"
          @update:zoom="zoom = $event"
          @update:roads="roads = $event"
        >
          <template #clock>
            <SimulationControls
              :game="game"
              :running="running"
              :speed="speed"
              @advance="advanceOneMonth"
              @advance-months="advanceMonths"
              @toggle="toggleRunning"
              @speed="setSpeed"
            />
          </template>
        </MapPanel>
        <Transition name="command-panel">
          <section v-show="commandPanel" id="command-panel" class="command-panel" :class="{ 'place-panel': commandPanel === 'place' }"
            :aria-label="commandPanel === 'government' ? t('Government panel') : panelTitle && t(panelTitle)">
            <header class="command-panel-heading">
              <h2>{{ panelTitle && t(panelTitle) }}</h2>
              <button ref="panelClose" type="button" class="panel-close" :aria-label="t('Close panel')" @click="closePanel">×</button>
            </header>
            <div ref="panelBody" class="command-body" tabindex="0" :aria-label="t('Panel contents')">
              <InspectorPanel v-if="commandPanel === 'place' && selected.size"
                v-model:household="selectedHousehold" :game="game" :selected="selected"
                @clear="closeInspector" @inspect-rules="openWorkbench()" @locate="locate"
                @causes="openModal({ kind: 'causes', ids: $event })" />
              <template v-else-if="commandPanel === 'record'">
                <MetricsStrip :game="game" />
                <InspectorPanel :game="game" :selected="countryScope" @inspect-rules="openWorkbench()" @locate="locate"
                  @causes="openModal({ kind: 'causes', ids: $event })" />
                <p class="session-details">{{ t("Seed: {1} · {2}", game.model.seed, t(saveFailed ? 'Export to save progress' : 'Progress saves automatically')) }}</p>
              </template>
              <HarvestBriefing v-else-if="commandPanel === 'briefing' && game.scenario" :game="game" :district="game.scenario"
                @preview="previewDistrictAction" @locate="locateDistrict" />
              <p v-if="commandPanel === 'government' && game.model.society !== 'agrarian' && game.model.budget.funding < 0.99"
                class="budget-alert">{{ t("Public services received {1} of promised funding this month.", [(formatPercent(game.model.budget.funding))]) }}</p>
              <KeepAlive>
                <GovernmentDesk v-if="commandPanel === 'government'" :game="game" :selected="selected"
                  @preview="preview" @error="toast($event, true)" @pause-editing="pause"
                  @causes="openModal({ kind: 'causes', ids: $event })" @locate="locate" @export-data="exportAccounts" />
              </KeepAlive>
            </div>
          </section>
        </Transition>
      </div>

      <nav ref="commandBar" class="command-bar" :aria-label="t('Country commands')">
        <button type="button" data-panel="record" :aria-expanded="commandPanel === 'record'" aria-controls="command-panel" @click="togglePanel('record')">{{ t("Country record") }}</button>
        <button type="button" data-panel="government" :aria-expanded="commandPanel === 'government'" aria-controls="command-panel" @click="togglePanel('government')">
          {{ t(governmentLabel) }}<span v-if="game.model.society !== 'agrarian' && game.model.budget.funding < 0.99" class="funding-warning" aria-hidden="true">!</span>
        </button>
        <button v-if="selected.size" type="button" data-panel="place" :aria-label="t('Inspect selection')" :aria-expanded="commandPanel === 'place'" aria-controls="command-panel" @click="togglePanel('place')">{{ t("Place") }}</button>
        <button v-if="game.scenario" type="button" data-panel="briefing" :aria-label="t('The Lean Season briefing')" :aria-expanded="commandPanel === 'briefing'" aria-controls="command-panel" @click="togglePanel('briefing')">{{ t("Briefing") }}</button>
        <button v-else-if="!game.model.society && game.model.tick === 0" type="button" @click="openModal({ kind: 'new', preset: 'lean-season' })">{{ t("Play The Lean Season") }}</button>
        <button v-if="game.ended" id="report" type="button" @click="openModal({ kind: 'report' })">{{ t(game.model.society === 'agrarian' ? 'Read the harvest record' : 'Read your legacy') }}</button>
      </nav>
    </main>

    <HelpDialog v-if="modal?.kind === 'help'" :game="game" @close="closeModal" />
    <SaveDialog v-else-if="modal?.kind === 'save'" :game="game" @close="closeModal" @restore="restoreGame" />
    <NewCountryDialog v-else-if="modal?.kind === 'new'" :game="game" :preset="modal.preset" @close="closeModal" @create="createCountry" />
    <CauseDialog v-else-if="modal?.kind === 'causes'" :game="game" :ids="modal.ids" @close="closeModal" @inspect-rules="openWorkbench" />
    <PolicyPreviewDialog v-else-if="modal?.kind === 'preview'" :preview="modal.preview" :model="game.model" @close="closeModal" @enact="enactPreview" />
    <ReportDialog v-else-if="modal?.kind === 'report'" :game="game" @close="closeModal" @new-country="openModal({ kind: 'new' })" />

    <div v-if="notification" id="toast" role="status" class="toast" :class="{ error: notification.error }">
      {{ notification.error && !notification.args.length ? policyErrorText(notification.message) : t(notification.message, notification.args) }}
    </div>
  </div>
</template>

<style scoped>
.game-session {
  --hud-bg: #1b2a25;
  --hud-surface: #27392f;
  --hud-border: #58664f;
  --hud-text: #f3edda;
  --hud-muted: #c9c6ae;
  --hud-accent: #ead599;
  height: 100dvh;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  overflow: hidden;
  background: var(--hud-bg);
}
.game-shell {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  min-height: 0;
  min-width: 0;
  max-width: none;
  margin: 0;
  padding: 0;
}
.atlas-stage {
  --atlas-clock-clearance: 4.65rem;
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.atlas-stage :deep(#map) { touch-action: none; cursor: grab; }
.atlas-stage :deep(#map[data-panning]) { cursor: grabbing; }
.command-bar {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-wrap: wrap;
  gap: .3rem .4rem;
  min-width: 0;
  padding: .38rem .5rem max(.38rem, env(safe-area-inset-bottom));
  border-top: 1px solid var(--hud-border);
  background: linear-gradient(175deg, var(--hud-surface), var(--hud-bg) 65%);
}
.command-bar button, .panel-close {
  border: 1px solid var(--hud-border);
  border-radius: 3px;
  background: #1d2b24;
  color: var(--hud-text);
  box-shadow: inset 0 1px #e6edbe19;
  line-height: 1.2;
}
.command-bar button {
  min-height: 40px;
  padding: .4rem clamp(.5rem, 2vw, 1.3rem);
  font-size: 13px;
  font-weight: 650;
}
.command-bar button[aria-expanded='true'], .command-bar #report {
  border-color: #b7a56f;
  background: #46442f;
  color: var(--hud-accent);
  box-shadow: inset 0 -2px var(--hud-accent);
}
.command-bar button:hover, .panel-close:hover { background-color: #384b3b; }
.command-bar button:focus-visible, .panel-close:focus-visible, .command-body:focus-visible {
  outline: 2px solid var(--hud-accent);
  outline-offset: -2px;
}
.funding-warning { margin-left: .4rem; color: #fed3a7; }
.command-panel {
  position: absolute;
  z-index: 10;
  inset: clamp(.55rem, 1.15vw, 1rem) clamp(.55rem, 1.15vw, 1rem) var(--atlas-clock-clearance) auto;
  width: min(650px, 60%);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--hud-border);
  border-radius: 5px;
  background: var(--paper);
  box-shadow: 0 6px 24px #0b211e9c;
}
.command-panel.place-panel { width: min(385px, 48%); }
.command-panel-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: .6rem;
  padding: .35rem .7rem .35rem 1rem;
  border-bottom: 1px solid var(--hud-border);
  color: var(--hud-text);
  background: linear-gradient(165deg, var(--hud-surface), var(--hud-bg) 70%);
}
.command-panel-heading h2 { font-size: 1.15rem; line-height: 1.2; letter-spacing: 0; }
.panel-close { flex: 0 0 36px; width: 36px; height: 36px; font-size: 23px; }
.command-body { min-width: 0; overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
.command-body :deep(.panel) { min-height: 0; border: 0; border-radius: 0; }
.command-body :deep(.desk-tabs) { gap: .9rem; height: 44px; overflow-x: auto; padding-inline: .85rem; }
.command-body :deep(.desk-note) { display: none; }
.command-body :deep(.desk-content) { padding: .85rem; }
.command-body :deep(.cabinet-layout) { grid-template-columns: minmax(0, 1fr); gap: 1rem; }
.command-body :deep(.budget-note) { border-left: 0; padding: 1rem 0 0; }
.command-body :deep(.metrics) { grid-template-columns: repeat(2, minmax(0, 1fr)); margin: .75rem; }
.command-body :deep(.metric) { padding: .7rem; border-block-end: 1px solid var(--line); }
.command-body :deep(.metric strong) { font-size: clamp(18px, 3.2vw, 27px); }
.command-body :deep(.metric svg) { width: clamp(26px, 5vw, 48px); }
.command-body :deep(.metric:last-child) { grid-column: span 2; }
.command-body :deep(.grain-ledger > h2) { display: none; }
.command-body :deep(.harvest-brief) { margin: .85rem; }
.session-details { padding: .75rem 1.15rem; border-top: 1px solid var(--line); color: var(--muted); font-size: 11px; }
.budget-alert { margin: .75rem; padding: .55rem .7rem; border: 1px solid #aa7f51; color: var(--ink); }
.command-panel-enter-active, .command-panel-leave-active { transition: opacity 140ms ease; }
.command-panel-enter-from, .command-panel-leave-to { opacity: 0; pointer-events: none; }
.game-session :deep(.toast) { top: 3.5rem; bottom: auto; pointer-events: none; }
@media (max-width: 740px) {
  .command-panel, .command-panel.place-panel {
    inset: auto .35rem var(--atlas-clock-clearance);
    width: auto;
    height: min(72%, calc(100% - var(--atlas-clock-clearance) - .35rem));
  }
  .command-bar button { min-height: 38px; font-size: 12px; }
  .command-body :deep(.grain-ledger) { padding: .8rem; }
  .command-body :deep(.policy-grid), .command-body :deep(.news-grid) { grid-template-columns: minmax(0, 1fr); }
}
@media (max-height: 430px) {
  .atlas-stage { --atlas-clock-clearance: 3.75rem; }
  .command-panel, .command-panel.place-panel { height: auto; top: .25rem; }
}
@media (prefers-reduced-motion: reduce) {
  .command-panel-enter-active, .command-panel-leave-active { transition: none; }
}
</style>
