<script setup lang="ts">
import { locale, t } from '../i18n';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { scopeCells } from '../sim/policy';
import type { Game } from '../sim/types';
import type { AtlasMonth, AtlasSection } from '../ui/atlas-month';
import { formatMonth } from '../ui/format';
import { attachMap } from '../ui/map';
import { ALL_LAYERS, LAYERS, type Layer } from '../ui/map-layers';

const props = defineProps<{
  game: Game;
  month?: AtlasMonth;
  selected: Set<number>;
  layers: Layer[];
  zoom: number;
  roads: boolean;
  darkMode: boolean;
}>();

const emit = defineEmits<{
  select: [ids: number[], additive: boolean];
  inspect: [cell: number, section: AtlasSection];
  'update:layers': [layers: Layer[]];
  'update:zoom': [zoom: number];
  'update:roads': [roads: boolean];
}>();

const canvas = ref<HTMLCanvasElement>();
const cameraPan = { x: 0, y: 0 };
let destroyMap: (() => void) | undefined;

const availableLayers = computed(() => {
  if (props.game.model.society === 'agrarian') return LAYERS
    .filter(layer => ['soilWaterMm', 'foodSecurity', 'population', 'trade'].includes(layer.id))
    .map(layer => layer.id === 'trade'
      ? { ...layer, name: 'Grain routes', low: 'Grain deliveries', high: 'More heavily traveled' }
      : layer);
  if (props.game.model.society === 'foundations') return LAYERS.filter(layer => layer.id !== 'industry' && layer.id !== 'pollution');
  return LAYERS;
});
const visibleLayers = computed(() => availableLayers.value.filter(layer => props.layers.includes(layer.id)));
const activeLayerIds = computed(() => new Set(visibleLayers.value.map(layer => layer.id)));
const isOverview = computed(() => !visibleLayers.value.length || visibleLayers.value.length === availableLayers.value.length);
const singleLayer = computed(() => visibleLayers.value.length === 1 ? visibleLayers.value[0] : undefined);
const usesGradient = computed(() => singleLayer.value
  && !['industry', 'trade', 'events'].includes(singleLayer.value.id));
const warmGradient = computed(() => singleLayer.value?.id === 'crime' || singleLayer.value?.id === 'pollution');
const monthNote = computed(() => props.month?.tick === props.game.model.tick ? props.month.note : undefined);

function mountMap(): void {
  destroyMap?.();
  if (!canvas.value) return;
  const transition = props.month?.transition;
  destroyMap = attachMap(canvas.value, {
    game: props.game,
    selected: props.selected,
    layers: isOverview.value ? [...ALL_LAYERS] : [...activeLayerIds.value],
    zoom: props.zoom,
    roads: props.roads,
    transition: transition?.current === props.game ? transition : undefined,
    highlightedCell: monthNote.value?.cell,
    pan: cameraPan,
    onZoom: value => emit('update:zoom', value),
    onResetCamera: resetCamera,
    onSelect: (ids, additive) => emit('select', ids, additive),
  });
}

function chooseRegion(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  if (value === '') return;
  emit('select', scopeCells(props.game.model, { kind: 'region', id: Number(value) }), false);
}

function setRoads(event: Event): void {
  emit('update:roads', (event.target as HTMLInputElement).checked);
}

function zoomBy(delta: number): void {
  emit('update:zoom', Math.max(0.6, Math.min(3, props.zoom + delta)));
}

function resetCamera(): void {
  cameraPan.x = cameraPan.y = 0;
  if (props.zoom === 1) mountMap();
  else emit('update:zoom', 1);
}
watch(() => props.game.model.seed, () => { cameraPan.x = cameraPan.y = 0; });

function showOverview(): void {
  emit('update:layers', [...ALL_LAYERS]);
}

function toggleLayer(layer: Layer): void {
  if (isOverview.value) {
    emit('update:layers', [layer]);
    return;
  }

  const next = new Set(activeLayerIds.value);
  if (next.has(layer)) next.delete(layer);
  else next.add(layer);

  if (next.size === 0) {
    showOverview();
    return;
  }

  emit('update:layers', availableLayers.value.filter(candidate => next.has(candidate.id)).map(candidate => candidate.id));
}

onMounted(mountMap);
onBeforeUnmount(() => destroyMap?.());
watch(
  () => [props.game, props.selected, props.layers.join('|'), props.zoom, props.roads, props.darkMode, locale.value],
  () => void nextTick(mountMap),
  { flush: 'post' },
);
</script>

<template>
  <div class="atlas-map">
    <div class="map-wrap">
      <canvas ref="canvas" id="map" tabindex="0" :aria-label="t('Country map. Click or tap a mapxel to select it. Drag, use the arrow keys, or use W A S D to pan. Hold Shift while dragging to select an area.')" />
      <div id="map-tooltip" role="tooltip" />
    </div>

    <div class="atlas-toolbar">
      <h2 class="hud-frame">{{ game.model.society === 'agrarian' ? t('Field atlas') : t('Country atlas') }}</h2>
      <div class="atlas-layers hud-frame" role="group" :aria-label="t('Visible map layers')">
        <button
          :aria-pressed="isOverview"
          :title="t('Show a summary of every map layer')"
          @click="showOverview"
        >
          {{ t("Overview") }}
        </button>
        <button
          v-for="candidate in availableLayers"
          :key="candidate.id"
          :aria-pressed="activeLayerIds.has(candidate.id) && !isOverview"
          :title="t('Toggle {1} layer', t(candidate.name))"
          @click="toggleLayer(candidate.id)"
        >
          {{ t(candidate.name) }}
        </button>
      </div>
      <select id="region" :aria-label="t('Select a region')" @change="chooseRegion">
        <option value="">{{ t("Explore a region") }}</option>
        <option v-for="(region, index) in game.model.regions" :key="region" :value="index">{{ region }}</option>
      </select>

      <div v-if="singleLayer || game.model.society !== 'agrarian'" class="atlas-key hud-frame">
        <span v-if="singleLayer" class="atlas-key-range">
          {{ t(singleLayer.low) }}
          <i v-if="usesGradient" class="legend-gradient" :class="{ warm: warmGradient, water: singleLayer.id === 'soilWaterMm' }" />
          <span v-if="singleLayer.high">{{ t(singleLayer.high) }}</span>
        </span>
        <label v-if="game.model.society !== 'agrarian'"><input id="roads" type="checkbox" :checked="roads" @change="setRoads" /> {{ t("Neighbor links") }}</label>
      </div>
    </div>

    <div class="atlas-camera hud-frame" role="group" :aria-label="t('Map zoom')">
      <button id="zoom-in" :aria-label="t('Zoom in')" aria-keyshortcuts="Plus" :title="t('Zoom in (+)')" @click="zoomBy(0.2)">+</button>
      <button id="zoom-out" :aria-label="t('Zoom out')" aria-keyshortcuts="-" :title="t('Zoom out (−)')" @click="zoomBy(-0.2)">−</button>
      <button id="zoom-reset" :aria-label="t('Reset zoom')" aria-keyshortcuts="0" :title="t('Reset camera (0)')" @click="resetCamera">1×</button>
    </div>

    <div class="atlas-controls">
      <div v-if="monthNote" :key="game.model.tick" class="atlas-note hud-frame" role="group" :aria-label="t('Monthly field note')">
        <div>
          <p><span class="atlas-note-date">{{ formatMonth(game.model.tick) }}</span><strong>{{ monthNote.title }}</strong></p>
          <p class="atlas-note-detail">{{ monthNote.detail }}</p>
        </div>
        <button @click="emit('inspect', monthNote.cell, monthNote.section)">{{ t('Inspect {1}', game.model.cells[monthNote.cell].name) }}</button>
      </div>
      <div class="atlas-dock"><slot name="clock" /></div>
    </div>
  </div>
</template>

<style scoped>
.atlas-map {
  --hud-gap: clamp(.5rem, 1.2vw, 1.125rem);
  --hud-base: var(--hud-bg, #18251f);
  --hud-raised: var(--hud-surface, #2b3b31);
  --hud-edge: var(--hud-border, #65735d);
  --atlas-text: var(--hud-text, #f5eedb);
  --atlas-muted: var(--hud-muted, #bdc9b6);
  --hud-gold: var(--hud-accent, #f0cc7e);
  --hud-shadow: 0 3px 12px #0e201f70, inset 0 1px #e6edbe20;
  position: relative;
  overflow: hidden;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: #144c72;
}
.map-wrap { position: absolute; inset: 0; width: 100%; height: 100%; }
.map-wrap::after { position: absolute; inset: 0; pointer-events: none; content: ''; box-shadow: inset 0 -18px 37px #132f3463, inset 0 7px 24px #132f343d; }
#map { cursor: grab; }
#map[data-panning] { cursor: grabbing; }
#map:focus-visible { outline: 2px solid var(--hud-gold); outline-offset: -3px; }
#map-tooltip { z-index: 4; border: 1px solid var(--hud-edge); background: var(--hud-base); color: var(--atlas-text); font-size: 12px; line-height: 1.45; }
.atlas-toolbar {
  position: absolute;
  inset: var(--hud-gap) var(--hud-gap) auto;
  z-index: 1;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: start;
  gap: .4rem;
  pointer-events: none;
}
.hud-frame, #region {
  border: 1px solid var(--hud-edge);
  border-radius: 4px;
  background: linear-gradient(160deg, var(--hud-raised), var(--hud-base) 70%);
  box-shadow: var(--hud-shadow);
  color: var(--atlas-text);
  pointer-events: auto;
}
.atlas-toolbar h2 { padding: .6rem .75rem; white-space: nowrap; font-size: 17px; line-height: 20px; letter-spacing: 0; }
.atlas-layers {
  display: flex;
  width: fit-content;
  max-width: 100%;
  min-width: 0;
  gap: 2px;
  padding: 2px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
  scrollbar-color: #839077 transparent;
}
.atlas-layers button, .atlas-camera button, .atlas-note button {
  flex: none;
  border: 1px solid transparent;
  border-radius: 2px;
  background: transparent;
  color: var(--atlas-text);
  font-size: 12px;
  line-height: 1.25;
}
.atlas-layers button { min-height: 34px; padding: 0 .58rem; white-space: nowrap; }
.atlas-layers button[aria-pressed='true'] { border-color: #b6a36f; background: #45422e; color: var(--hud-gold); box-shadow: inset 0 -2px var(--hud-gold); }
.atlas-layers button:hover:not([aria-pressed='true']), .atlas-camera button:hover, .atlas-note button:hover { background-color: #3d5040; }
.atlas-layers button:focus-visible, .atlas-camera button:focus-visible, .atlas-note button:focus-visible, #region:focus-visible {
  outline: 2px solid var(--hud-gold);
  outline-offset: -2px;
}
#region { min-height: 40px; width: auto; max-width: 11rem; padding: 0 .65rem; color-scheme: dark; }
.atlas-key { grid-column: 2; width: fit-content; max-width: 100%; display: flex; align-items: center; flex-wrap: wrap; gap: .4rem .8rem; padding: .38rem .55rem; }
.atlas-key-range { display: flex; align-items: center; gap: .45rem; min-width: 0; color: var(--atlas-muted); font-size: 11px; }
.atlas-key label { display: flex; align-items: center; gap: .3rem; color: var(--atlas-text); font-size: 11px; white-space: nowrap; }
.atlas-key input { margin: 0; accent-color: var(--hud-gold); }
.legend-gradient { flex-shrink: 0; }
.legend-gradient.water { background: linear-gradient(90deg, #d69445, #9cb44b, #5fb3dd); }
.atlas-camera {
  position: absolute;
  top: calc(var(--hud-gap) + 3rem);
  left: var(--hud-gap);
  z-index: 2;
  display: flex;
  flex-direction: column;
  padding: 2px;
}
.atlas-camera button { width: 36px; height: 34px; font-size: 18px; }
.atlas-camera button + button { border-top-color: var(--hud-edge); }
.atlas-camera #zoom-reset { font-size: 13px; }
.atlas-controls {
  position: absolute;
  left: var(--hud-gap);
  bottom: var(--hud-gap);
  display: grid;
  justify-items: start;
  gap: .45rem;
  max-width: calc(100% - var(--hud-gap) * 2 - 3rem);
  pointer-events: none;
}
.atlas-dock, .atlas-note { position: relative; z-index: 3; }
.atlas-dock { max-width: 100%; pointer-events: auto; }
.atlas-dock:has(.time-jump[open]) { z-index: 11; }
.atlas-note {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: .25rem .55rem;
  padding: .35rem .45rem .35rem .6rem;
  border-inline-start: 3px solid var(--hud-gold);
  animation: show-field-note 210ms ease-out both;
}
.atlas-note p { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 .5rem; font-size: 12px; line-height: 1.4; }
.atlas-note-date { color: var(--atlas-muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.atlas-note .atlas-note-detail { color: var(--atlas-muted); }
.atlas-note button { flex-shrink: 1; padding: .4rem .5rem; min-height: 34px; border-color: var(--hud-edge); color: var(--hud-gold); text-align: left; }
@keyframes show-field-note { from { opacity: 0; transform: translateY(3px); } }
@media (prefers-reduced-motion: reduce) { .atlas-note { animation: none; } }
@media (max-width: 680px) {
  .atlas-toolbar { grid-template-columns: minmax(0, 1fr) auto; gap: .35rem; }
  .atlas-toolbar h2 { justify-self: start; }
  #region { grid-area: 1 / 2; }
  .atlas-layers { grid-area: 2 / 1 / 3 / -1; }
  .atlas-layers button { min-height: 38px; padding-inline: .35rem; font-size: 11px; }
  .atlas-key { grid-area: 3 / 1 / 4 / -1; max-width: calc(100% - 8.25rem); }
  .atlas-key-range, .atlas-key label { flex-wrap: wrap; }
  .atlas-camera { top: calc(var(--hud-gap) + 5.8rem); left: auto; right: var(--hud-gap); flex-direction: row; }
  .atlas-camera button { width: 39px; height: 38px; }
  .atlas-camera button + button { border-top-color: transparent; border-left-color: var(--hud-edge); }
  .atlas-controls { right: var(--hud-gap); max-width: none; }
  .atlas-dock { width: 100%; }
  .atlas-note { width: fit-content; max-width: 100%; }
}
@media (max-width: 740px) { :global(.atlas-stage.has-overlay .atlas-camera) { visibility: hidden; } }
@media (orientation: landscape) and (max-height: 460px) {
  .atlas-toolbar { grid-template-columns: auto minmax(0, 1fr) auto; }
  .atlas-layers, #region, .atlas-key { grid-area: auto; }
  .atlas-key { grid-column: 2; }
  .atlas-toolbar h2 { padding: .4rem .55rem; }
  #region { min-height: 34px; max-width: 8.25rem; }
  .atlas-layers button { min-height: 28px; }
  .atlas-camera { top: calc(var(--hud-gap) + 2.45rem); left: auto; right: var(--hud-gap); flex-direction: row; }
  .atlas-camera button { width: 35px; height: 32px; }
  .atlas-camera button + button { border-top-color: transparent; border-left-color: var(--hud-edge); }
  .atlas-controls { right: var(--hud-gap); display: flex; flex-direction: row-reverse; align-items: flex-end; justify-content: flex-end; max-width: none; }
  .atlas-dock { width: auto; flex-shrink: 0; }
  .atlas-note { flex-wrap: wrap; padding: .3rem .4rem; }
  .atlas-note button { min-height: 28px; }
}
</style>
