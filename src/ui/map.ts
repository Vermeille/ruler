import { t } from '../i18n';
import { clamp } from '../sim/math';
import type { Game, Mapxel, Model } from '../sim/types';
import { deriveMapActivity, formatGrainMass, formatMapEvent, type FoodFlow } from './map-activity';
import { formatDecimal, formatNumber, formatPercent } from './format';
import { ALL_LAYERS, isHeatmapLayer, type HeatmapLayer, type Layer } from './map-layers';
import { terrainIdentity } from './map-terrain';
import { diamond, fitCountry, project, tileAt, type AtlasView, type Point } from './isometric';
import { onLandscapeReady } from './landscape-art';
import { paintCountry, surveyLandscape, type Landscape } from './landscape';
import { cropWaterAvailability } from '../sim/rules/weather';

export { ALL_LAYERS, LAYERS, type Layer } from './map-layers';
export const SECTOR_COLORS = { agriculture: '#b3c571', manufacturing: '#c88a5e', services: '#64a2b0', sports: '#ae83ae' };
const sectors = ['agriculture', 'manufacturing', 'services', 'sports'] as const;
const dominantSector = (c: Mapxel) => sectors.reduce((a, b) => c[a] > c[b] ? a : b);

function layerColor(c: Mapxel, layer: HeatmapLayer): string {
  if (layer === 'industry') return SECTOR_COLORS[dominantSector(c)];
  if (layer === 'soilWaterMm') return `hsl(${34 + 172 * clamp(c.soilWaterMm / 125)}, 67%, 48%)`;
  const value = layer === 'wealth' ? c.cash / Math.max(1, c.population) / 70 : layer === 'population' ? c.population / 850 : c[layer];
  const highIsBad = layer === 'crime' || layer === 'pollution';
  return `hsl(${highIsBad ? 123 - 120 * clamp(value) : 14 + 134 * clamp(value)}, 64%, 49%)`;
}

export interface MapOptions {
  game: Game;
  selected: Set<number>;
  layers: Layer[];
  zoom: number;
  roads: boolean;
  pan: Point;
  transition?: { previous: Game; startedAt: number; durationMs: number };
  highlightedCell?: number;
  onZoom: (value: number) => void;
  onResetCamera: () => void;
  onSelect: (ids: number[], additive: boolean) => void;
}

interface ProjectedFlow {
  flow: FoodFlow;
  start: Point;
  step: Point;
  length: number;
}

interface MapDrag {
  pointer: number;
  start: Point;
  last: Point;
  box: boolean;
  moved: boolean;
}

// Settled months can reattach the renderer while the canvas still owns the pointer.
const activeDrags = new WeakMap<HTMLCanvasElement, MapDrag>();
const panKeys: Record<string, [number, number]> = {
  arrowright: [-1, 0], d: [-1, 0], arrowleft: [1, 0], a: [1, 0],
  arrowup: [0, 1], w: [0, 1], arrowdown: [0, -1], s: [0, -1],
};

export function attachMap(canvas: HTMLCanvasElement, { transition, ...options }: MapOptions): () => void {
  const ctx = canvas.getContext('2d')!, m = options.game.model;
  const visibleLayers = new Set(options.layers);
  const overview = options.layers.length === ALL_LAYERS.length;
  const scene = surveyLandscape(options.game);
  const activity = deriveMapActivity(options.game, visibleLayers);
  const heat = overview ? [] : options.layers.filter(isHeatmapLayer);
  const background = document.createElement('canvas');
  const terrain = background.getContext('2d')!;
  const tooltip = canvas.parentElement!.querySelector<HTMLElement>('[role="tooltip"]')!;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let prior: HTMLCanvasElement | undefined;
  let priorScene: Landscape | undefined;
  const signals = [
    ...activity.events.map(e => ({ id: e.cell, glyph: e.glyph, color: e.tone === 'bad' ? '#b43232' : '#437b9c', text: `${t(e.event.level)} · ${formatMapEvent(e.event)}` })),
    ...activity.markers.map(s => ({ id: s.cell, glyph: s.glyph, color: s.kind === 'industry' ? '#bc8820' : s.tone === 'bad' ? '#b75036' : '#398c56', text: s.label })),
  ].filter((s, i, all) => all.findIndex(other => other.id === s.id) === i).slice(0, overview ? 4 : 12);
  let frame = 0, lastFrame = 0, dpr = 1, disposed = false;
  let view: AtlasView;
  let drag = activeDrags.get(canvas);
  if (drag && !canvas.hasPointerCapture(drag.pointer)) {
    activeDrags.delete(canvas);
    canvas.removeAttribute('data-panning');
    drag = undefined;
  }
  let hover: Mapxel | undefined;
  let projectedFlows: ProjectedFlow[] = [];
  const point = (e: PointerEvent | WheelEvent): Point => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const center = (cell: Mapxel) => project(view, cell.x, cell.y);
  const at = (p: Point) => {
    const cell = tileAt(view, p);
    return cell.x >= 0 && cell.y >= 0 && cell.x < m.width && cell.y < m.height ? m.cells[cell.y * m.width + cell.x] : undefined;
  };
  const markerPosition = (id: number) => {
    const p = center(m.cells[id]);
    return { x: p.x, y: p.y - Math.max(14, view.halfWidth * 0.84) };
  };
  function signalAt(p: Point) {
    return signals.find(signal => {
      const pin = markerPosition(signal.id);
      return Math.hypot(pin.x - p.x, pin.y - p.y) <= 14;
    });
  }

  function flowAt(p: Point): FoodFlow | undefined {
    let distance = 6;
    let closest: FoodFlow | undefined;
    for (const { flow, start, step, length } of projectedFlows) {
      const x = p.x - start.x, y = p.y - start.y;
      const progress = (x * step.x + y * step.y) / (length * length);
      if (progress < 0.1 || progress > 0.9) continue;
      const offset = Math.abs(x * step.y - y * step.x) / length;
      if (offset >= distance) continue;
      distance = offset;
      closest = flow;
    }
    return closest;
  }

  function tooltipText(c: Mapxel): string {
    const labels = activity.labelsByCell.get(c.id) ?? [];
    const parts = [c.name, t(terrainIdentity(c, m).label)];
    const residents = t('{1} residents', formatNumber(c.population));
    const soilWater = () => t('{1} mm in the root zone', formatDecimal(c.soilWaterMm, { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
    const wealth = (digits: number) => t('₡{1} / resident', formatDecimal(c.cash / Math.max(1, c.population), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }));
    if (m.society === 'agrarian') {
      if (c.biome === 'water') return t('Sea');
      const water = cropWaterAvailability(c);
      parts.push(t(water === 0 ? 'Arid soil' : water < 1 ? 'Dry soil' : 'Moist soil'), soilWater(), residents);
      if (m.tick > 0) parts.push(t('{1} harvested this month', formatGrainMass(c.foodMade)));
    } else if (overview) {
      parts.push(residents, t('{1} approval', formatPercent(c.approval)), wealth(0));
    } else {
      for (const layer of options.layers) {
        if (layer === 'approval') parts.push(t('{1} approval', formatPercent(c.approval)));
        else if (layer === 'wealth') parts.push(wealth(1));
        else if (layer === 'foodSecurity') parts.push(t('{1} food needs met', formatPercent(c.foodSecurity)));
        else if (layer === 'soilWaterMm') parts.push(soilWater());
        else if (layer === 'crime') parts.push(t('{1} of safety-need value lost to crime pressure', formatPercent(c.crime)));
        else if (layer === 'population') parts.push(residents);
        else if (layer === 'pollution') parts.push(t('{1} pollution', formatPercent(c.pollution)));
        else if (layer === 'industry') parts.push(t(`${dominantSector(c)} economy`));
      }
    }

    parts.push(...labels);
    return parts.join(' · ');
  }


  function paintTerrain(surface: CanvasRenderingContext2D, model: Model, landscape: Landscape): void {
    surface.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintCountry(surface, view, model, landscape);
    for (const cell of landscape.land) {
      const p = center(cell);
      for (const layer of heat) {
        diamond(surface, view, p);
        surface.globalAlpha = heat.length > 1 ? 0.33 : 0.64;
        surface.fillStyle = layerColor(cell, layer); surface.fill();
      }
      surface.globalAlpha = 1;
      if (options.roads && model.society !== 'agrarian') {
        surface.strokeStyle = 'rgba(255,244,208,.58)'; surface.lineWidth = 1;
        for (const id of model.neighbors[cell.id]) {
          if (id <= cell.id) continue;
          const other = center(model.cells[id]);
          surface.beginPath(); surface.moveTo(p.x, p.y); surface.lineTo(other.x, other.y); surface.stroke();
        }
      }
      if (options.selected.has(cell.id)) {
        diamond(surface, view, p);
        surface.fillStyle = 'rgba(250,237,156,.22)'; surface.fill();
        surface.strokeStyle = '#fff3a7'; surface.lineWidth = 2; surface.stroke();
      }
    }
    surface.textAlign = 'center'; surface.textBaseline = 'top';
    surface.font = '600 13px "Barlow Condensed","Liberation Sans Narrow",sans-serif';
    for (const town of landscape.towns) {
      const p = center(town);
      const labelY = p.y + view.halfHeight * 0.9;
      surface.lineWidth = 3.2; surface.strokeStyle = 'rgba(29,43,32,.92)'; surface.strokeText(town.name, p.x, labelY);
      surface.fillStyle = '#fff7de'; surface.fillText(town.name, p.x, labelY);
    }
  }

  function motionProgress(now: number): number {
    return transition && transition.durationMs > 0 && !reducedMotion.matches
      ? clamp((now - transition.startedAt) / transition.durationMs)
      : 1;
  }

  function rebuild(): void {
    if (disposed) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    dpr = Math.min(3, window.devicePixelRatio || 1);
    view = fitCountry(scene.land, rect.width, rect.height, options.zoom, options.pan);
    canvas.width = background.width = Math.round(rect.width * dpr);
    canvas.height = background.height = Math.round(rect.height * dpr);
    paintTerrain(terrain, m, scene);
    if (transition && motionProgress(performance.now()) < 1) {
      prior ??= document.createElement('canvas');
      prior.width = background.width;
      prior.height = background.height;
      priorScene ??= surveyLandscape(transition.previous);
      paintTerrain(prior.getContext('2d')!, transition.previous.model, priorScene);
    }
    projectedFlows = [];
    for (const flow of activity.foodFlows) {
      const a = center(m.cells[flow.from]), b = center(m.cells[flow.to]);
      if (Math.max(a.x, b.x) < 0 || Math.min(a.x, b.x) > view.width ||
          Math.max(a.y, b.y) < 0 || Math.min(a.y, b.y) > view.height) continue;
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
      if (length === 0) continue;
      // Separate opposite directions slightly and keep the endpoints clear.
      projectedFlows.push({
        flow,
        start: { x: a.x + dx * 0.13 - dy / length * 2.4, y: a.y + dy * 0.13 + dx / length * 2.4 },
        step: { x: dx * 0.74, y: dy * 0.74 },
        length: length * 0.74,
      });
      if (projectedFlows.length >= (overview ? 5 : 24)) break;
    }
    draw();
  }

  function paintFlows(progress: number): void {
    for (const [index, { flow, start, step, length }] of projectedFlows.entries()) {
      const strength = Math.sqrt(flow.amount / projectedFlows[0].flow.amount);
      const width = 0.9 + strength * 1.4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(64,43,20,.78)'; ctx.lineWidth = width + 1.5;
      ctx.beginPath(); ctx.moveTo(start.x, start.y); ctx.lineTo(start.x + step.x, start.y + step.y); ctx.stroke();
      ctx.strokeStyle = '#f9d982'; ctx.lineWidth = width; ctx.stroke();

      const unit = { x: step.x / length, y: step.y / length };
      const x = start.x + step.x * 0.68, y = start.y + step.y * 0.68;
      const size = 3 + strength * 1.8;
      ctx.beginPath();
      ctx.moveTo(x + unit.x * size, y + unit.y * size);
      ctx.lineTo(x - unit.x * size - unit.y * size * 0.65, y - unit.y * size + unit.x * size * 0.65);
      ctx.lineTo(x - unit.x * size + unit.y * size * 0.65, y - unit.y * size - unit.x * size * 0.65);
      ctx.closePath();
      ctx.fillStyle = '#f9d982'; ctx.fill();
      ctx.strokeStyle = '#654820'; ctx.lineWidth = 0.8; ctx.stroke();

      const cargo = (progress - index * 0.038) / 0.82;
      if (index >= 5 || cargo <= 0 || cargo >= 1) continue;
      ctx.beginPath();
      ctx.arc(start.x + step.x * cargo, start.y + step.y * cargo, 3.1 + strength * 1.4, 0, 2 * Math.PI);
      ctx.fillStyle = '#fff5c3'; ctx.fill();
      ctx.strokeStyle = '#6e4a21'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  function draw(now = performance.now()): void {
    if (!view || disposed) return;
    const progress = motionProgress(now);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (prior && progress < 1) {
      ctx.drawImage(prior, 0, 0);
      ctx.globalAlpha = progress * progress * (3 - 2 * progress);
    } else {
      prior = undefined;
      priorScene = undefined;
      transition = undefined;
    }
    ctx.drawImage(background, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const highlighted = options.highlightedCell === undefined ? undefined : m.cells[options.highlightedCell];
    if (highlighted && !options.selected.has(highlighted.id)) {
      diamond(ctx, view, center(highlighted));
      ctx.strokeStyle = '#283b34'; ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = '#fff2b0'; ctx.lineWidth = 2; ctx.stroke();
    }
    paintFlows(progress);
    for (const s of signals) {
      const p = markerPosition(s.id);
      ctx.beginPath(); ctx.moveTo(p.x - 5, p.y + 7); ctx.lineTo(p.x, p.y + 17); ctx.lineTo(p.x + 5, p.y + 7);
      ctx.fillStyle = s.color; ctx.fill();
      ctx.beginPath(); ctx.arc(p.x, p.y, 11.5, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 1.4; ctx.strokeStyle = '#f6e8b8'; ctx.stroke();
      ctx.fillStyle = 'white'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = 'bold 15px "DejaVu Sans",sans-serif'; ctx.fillText(s.glyph, p.x, p.y + 0.5);
    }
    if (hover && hover.biome !== 'water') {
      diamond(ctx, view, center(hover)); ctx.strokeStyle = '#fff6dc'; ctx.lineWidth = 2.3; ctx.stroke();
    }
    if (drag?.box && drag.moved) {
      const { start, last } = drag;
      ctx.fillStyle = 'rgba(246,239,177,.15)'; ctx.strokeStyle = '#fcf2c9'; ctx.lineWidth = 1;
      ctx.fillRect(start.x, start.y, last.x - start.x, last.y - start.y);
      ctx.strokeRect(start.x, start.y, last.x - start.x, last.y - start.y);
    }
  }

  function animate(now: number): void {
    const active = motionProgress(now) < 1;
    if (!active || now - lastFrame >= 32) { draw(now); lastFrame = now; }
    if (active) frame = requestAnimationFrame(animate);
  }
  canvas.onpointerdown = e => {
    if (!view || !e.isPrimary || drag) return;
    const start = point(e);
    const box = e.button === 0 && e.shiftKey && !e.altKey;
    drag = { pointer: e.pointerId, start, last: start, box, moved: false };
    canvas.setPointerCapture(e.pointerId);
    activeDrags.set(canvas, drag);
    tooltip.style.display = 'none';
  };
  canvas.onpointermove = e => {
    const p = point(e);
    if (drag) {
      if (e.pointerId !== drag.pointer) return;
      if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 5) return;
      drag.moved = true;
      const last = drag.last;
      drag.last = p;
      if (drag.box) draw();
      else {
        canvas.setAttribute('data-panning', '');
        hover = undefined;
        options.pan.x += (p.x - last.x) / view.halfWidth;
        options.pan.y += (p.y - last.y) / view.halfWidth;
        rebuild();
      }
      return;
    }
    const signal = signalAt(p);
    const flow = signal ? undefined : flowAt(p);
    hover = signal ? m.cells[signal.id] : at(p);
    if (flow) {
      hover = undefined;
      tooltip.textContent = t('{1} → {2} · {3} grain delivered this month',
        m.cells[flow.from].name, m.cells[flow.to].name, formatGrainMass(flow.amount));
    } else if (hover && hover.biome !== 'water') {
      const runoff = scene.riverM3[hover.id];
      const temperature = formatDecimal(hover.airTemperatureC, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      tooltip.textContent = signal ? `${hover.name} · ${signal.text}` : tooltipText(hover)
        + ` · ${temperature} °C · ${t('{1} mm precipitation', formatNumber(hover.precipitationMm))}`
        + (scene.watershed.drainageAreaKm2[hover.id] >= 20 ? ` · ${t('{1} m³ runoff this month', formatNumber(runoff))}` : '');
    }
    if (flow || (hover && hover.biome !== 'water')) {
      tooltip.style.display = 'block';
      tooltip.style.left = `${Math.max(4, Math.min(p.x + 14, canvas.clientWidth - tooltip.offsetWidth - 5))}px`;
      tooltip.style.top = `${Math.max(5, Math.min(p.y + 14, canvas.clientHeight - tooltip.offsetHeight - 5))}px`;
    } else tooltip.style.display = 'none';
    draw();
  };
  canvas.onpointerup = e => {
    if (drag?.pointer !== e.pointerId) return;
    const gesture = drag, end = point(e);
    drag = undefined;
    activeDrags.delete(canvas);
    canvas.removeAttribute('data-panning');
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (!gesture.moved && e.button === 0 && !e.altKey) {
      const pin = signalAt(end);
      const c = pin ? m.cells[pin.id] : at(end);
      options.onSelect(c && c.biome !== 'water' ? [c.id] : [], e.shiftKey);
    } else if (gesture.box && gesture.moved) {
      const start = gesture.start;
      const box = scene.land.filter(cell => {
        const p = center(cell);
        return p.x >= Math.min(start.x, end.x) && p.x <= Math.max(start.x, end.x)
          && p.y >= Math.min(start.y, end.y) && p.y <= Math.max(start.y, end.y);
      });
      options.onSelect(box.map(cell => cell.id), e.ctrlKey || e.metaKey);
    }
    draw();
  };
  function cancelDrag(e: PointerEvent): void {
    if (drag?.pointer !== e.pointerId) return;
    drag = undefined;
    activeDrags.delete(canvas);
    canvas.removeAttribute('data-panning');
    draw();
  }
  canvas.onpointercancel = canvas.onlostpointercapture = cancelDrag;
  canvas.onpointerleave = () => { hover = undefined; tooltip.style.display = 'none'; draw(); };
  canvas.oncontextmenu = e => e.preventDefault();
  const zoomBy = (delta: number) => options.onZoom(clamp(options.zoom + delta, 0.6, 3));
  const wheel = (e: WheelEvent) => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 0.15 : -0.15); };
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.onkeydown = e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const key = e.key.toLowerCase();
    const delta = panKeys[key];
    if (Array.isArray(delta)) {
      e.preventDefault();
      options.pan.x += delta[0];
      options.pan.y += delta[1];
      rebuild();
    } else if (key === '+' || key === '=' || key === '-') {
      e.preventDefault();
      zoomBy(key === '-' ? -0.2 : 0.2);
    } else if (key === '0') {
      e.preventDefault();
      options.onResetCamera();
    }
  };
  const observer = new ResizeObserver(rebuild);
  const unsubscribe = onLandscapeReady(rebuild);
  observer.observe(canvas); rebuild();
  if (motionProgress(performance.now()) < 1) frame = requestAnimationFrame(animate);
  return () => {
    disposed = true; observer.disconnect(); unsubscribe(); cancelAnimationFrame(frame);
    canvas.removeEventListener('wheel', wheel); tooltip.style.display = 'none';
    canvas.onpointerdown = canvas.onpointermove = canvas.onpointerup = canvas.onpointerleave = canvas.onpointercancel = canvas.onlostpointercapture = canvas.oncontextmenu = canvas.onkeydown = null;
  };
}
