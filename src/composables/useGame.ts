import { onBeforeUnmount, ref, shallowRef } from 'vue';
import { createMandate } from '../sim/world';
import type { MandateKind } from '../sim/harvest-mandate';
import { step } from '../sim/engine';
import { deserialize, serialize } from '../sim/save';
import type { Game } from '../sim/types';
import { atlasNote, type AtlasMonth } from '../ui/atlas-month';
import { ALL_LAYERS, type Layer } from '../ui/map-layers';
import { loadAutosave, storeAutosave } from '../ui/storage';

export interface GameNotifications {
  error(message: string, ...args: string[]): void;
}

export function useGame(notifications: GameNotifications) {
  const game = shallowRef<Game>(createMandate());
  const selected = ref<Set<number>>(new Set());
  const layers = ref<Layer[]>([...ALL_LAYERS]);
  const zoom = ref(1);
  const roads = ref(false);
  const running = ref(false);
  const speed = ref(1);
  const saveFailed = ref(false);
  const darkMode = ref(localStorage.getItem('commonwealth-theme') === 'dark');
  const ready = ref(false);
  const atlasMonth = shallowRef<AtlasMonth>();

  let timer: ReturnType<typeof setTimeout> | undefined;
  let atlasTimer: ReturnType<typeof setTimeout> | undefined;
  let stopAtMonth: number | undefined;

  function applyTheme(enabled: boolean): void {
    darkMode.value = enabled;
    document.body.classList.toggle('dark-mode', enabled);
    document.documentElement.style.colorScheme = enabled ? 'dark' : 'light';
    localStorage.setItem('commonwealth-theme', enabled ? 'dark' : 'light');
  }

  function setSelection(ids: number[], additive = false): void {
    const next = additive ? new Set(selected.value) : new Set<number>();
    for (const id of ids) {
      if (additive && next.has(id)) next.delete(id);
      else next.add(id);
    }
    selected.value = next;
  }

  function clearSelection(): void {
    selected.value = new Set();
  }

  function showDistrict(ids: number[]): void {
    setSelection(ids);
    layers.value = ['foodSecurity', 'trade'];
  }

  async function save(): Promise<void> {
    try {
      await storeAutosave(serialize(game.value));
      saveFailed.value = false;
    } catch {
      if (!saveFailed.value) {
        notifications.error(
          'Autosave is unavailable. Export a save to keep this mandate.',
        );
      }
      saveFailed.value = true;
    }
  }

  function pause(): void {
    running.value = false;
    stopAtMonth = undefined;
    clearTimeout(timer);
  }

  function advance(): void {
    if (game.value.ended) return;

    try {
      const previous = game.value;
      const current = step(previous);
      const tick = current.model.tick;
      const note = atlasNote(previous, current);
      const skipping = stopAtMonth !== undefined && tick < stopAtMonth;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      clearTimeout(atlasTimer);
      if (skipping || reducedMotion) atlasMonth.value = { tick, note };
      else {
        const durationMs = running.value && stopAtMonth === undefined ? Math.min(700, 900 / speed.value) : 700;
        atlasMonth.value = { tick, note, transition: { previous, current, startedAt: performance.now(), durationMs } };
        atlasTimer = setTimeout(() => { atlasMonth.value = { tick, note }; }, durationMs);
      }
      game.value = current;
      void save();
    } catch (error) {
      pause();
      notifications.error(
        'The month was rolled back: {1}', (error as Error).message,
      );
    }
  }

  function schedule(): void {
    clearTimeout(timer);
    if (!running.value || game.value.ended) return;

    timer = setTimeout(() => {
      advance();
      if (game.value.ended || (stopAtMonth !== undefined && game.value.model.tick >= stopAtMonth)) pause();
      else schedule();
    }, stopAtMonth === undefined ? 1200 / speed.value : 50);
  }

  function toggleRunning(): void {
    if (game.value.ended) return;
    if (running.value) { pause(); return; }
    running.value = true;
    schedule();
  }

  function advanceMonths(count: number): void {
    if (game.value.ended || !Number.isSafeInteger(count) || count < 1) return;
    pause();
    stopAtMonth = Math.min(game.value.model.mandate, game.value.model.tick + count);
    running.value = true;
    schedule();
  }

  function setSpeed(value: number): void {
    speed.value = value;
    schedule();
  }

  function replaceGame(next: Game): void {
    pause();
    clearTimeout(atlasTimer);
    atlasMonth.value = undefined;
    game.value = next;
    clearSelection();
    layers.value = [...ALL_LAYERS];
    zoom.value = 1;
    roads.value = false;
    if (next.scenario) showDistrict(next.scenario.cells);
    void save();
  }

  function newGame(seed: string, kind: MandateKind = 'agrarian'): void {
    replaceGame(createMandate(seed, kind));
  }

  async function restore(serialized: string): Promise<void> {
    replaceGame(deserialize(serialized));
  }

  async function initialize(): Promise<void> {
    applyTheme(darkMode.value);
    try {
      const saved = await loadAutosave();
      if (saved) {
        game.value = deserialize(saved);
        if (game.value.scenario) showDistrict(game.value.scenario.cells);
      }
    } catch {
      notifications.error(
        'The autosave could not be loaded. A fresh country is ready; you can import a backup.',
      );
    } finally {
      ready.value = true;
    }
  }

  onBeforeUnmount(() => {
    clearTimeout(timer);
    clearTimeout(atlasTimer);
  });

  return {
    game,
    selected,
    layers,
    zoom,
    roads,
    running,
    speed,
    saveFailed,
    darkMode,
    ready,
    atlasMonth,
    applyTheme,
    setSelection,
    showDistrict,
    clearSelection,
    save,
    pause,
    advance,
    advanceMonths,
    schedule,
    toggleRunning,
    setSpeed,
    replaceGame,
    newGame,
    restore,
    initialize,
  };
}
