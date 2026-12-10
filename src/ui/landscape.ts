import { buildWatershed, riverVolumesM3 } from '../sim/geography';
import { FOOTPATH_KG_PER_MONTH } from '../sim/grain-routes';
import { clamp, randomAt } from '../sim/math';
import { scopeCells } from '../sim/policy';
import { cropWaterAvailability } from '../sim/rules/weather';
import type { Game, Mapxel, Model } from '../sim/types';
import { diamond, project, type AtlasView, type Point } from './isometric';
import { paintField, paintObject, type MapArtwork } from './landscape-art';

type Surface = CanvasRenderingContext2D;
const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

/** Place the cartographic town symbol at the most populated tile of that town. */
function townCenters(land: Mapxel[]): Mapxel[] {
  const towns = new Map<string, Mapxel>();
  for (const cell of land) {
    if (cell.biome === 'city' && (towns.get(cell.name)?.population ?? -1) < cell.population) towns.set(cell.name, cell);
  }
  return [...towns.values()].sort((a, b) => b.population - a.population || a.id - b.id);
}

/** Show a connected backbone of the actual neighbor network between towns.
 * The detailed network remains available as a separate layer. */
function townRoads(model: Model, towns: Mapxel[]): [number, number][] {
  if (!towns.length) return [];
  const network = new Set([towns[0].id]);
  const edges: [number, number][] = [];
  for (const town of towns.slice(1)) {
    const queue = [town.id], previous = new Map([[town.id, -1]]);
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const id = queue[cursor];
      if (network.has(id)) {
        let current = id;
        while (previous.get(current)! >= 0) {
          const next = previous.get(current)!;
          edges.push([current, next]);
          network.add(next);
          current = next;
        }
        break;
      }
      const neighbors = [...model.neighbors[id]].sort((a, b) => model.cells[b].infrastructure - model.cells[a].infrastructure);
      for (const next of neighbors) {
        if (previous.has(next)) continue;
        previous.set(next, id);
        queue.push(next);
      }
    }
  }
  return edges;
}

function coastEdges(model: Model, cell: Mapxel): boolean[] {
  return SIDES.map(([dx, dy]) => {
    const x = cell.x + dx, y = cell.y + dy;
    return x < 0 || y < 0 || x >= model.width || y >= model.height || model.cells[y * model.width + x].biome === 'water';
  });
}

export function surveyLandscape(game: Game) {
  const { model } = game;
  const land = model.cells.filter(cell => cell.biome !== 'water').sort((a, b) => a.x + a.y - b.x - b.y || a.id - b.id);
  const towns = townCenters(land);
  const features = new Map<number, MapArtwork>();
  towns.forEach((town, index) => features.set(town.id, index === 0 ? 'capital' : 'town'));
  const industry = [...land].sort((a, b) => b.manufacturing * b.population - a.manufacturing * a.population);
  const mills: Mapxel[] = [];
  for (const cell of industry) {
    if (features.has(cell.id) || !cell.manufacturing || !cell.employment
      || mills.some(mill => Math.hypot(mill.x - cell.x, mill.y - cell.y) < 5)) continue;
    features.set(cell.id, 'mill');
    mills.push(cell);
    if (mills.length >= Math.ceil(towns.length / 2)) break;
  }
  for (const { action } of game.actionLog) {
    if (action.type !== 'invest' || action.project !== 'hospital') continue;
    const area = scopeCells(model, action.scope);
    const site = area.map(id => model.cells[id]).sort((a, b) => b.population - a.population)[0];
    if (site) features.set(site.id, 'hospital');
  }
  if (model.society !== 'agrarian') features.set(model.foreignMarket.port, 'harbor');
  const watershed = buildWatershed(model);
  return {
    land, towns, features, roads: model.society === 'agrarian' ? [] : townRoads(model, towns), watershed,
    riverM3: riverVolumesM3(model.cells, watershed),
    shores: new Map(land.map(cell => [cell.id, coastEdges(model, cell)])),
    noise: model.cells.map(cell => randomAt(model.seed, cell.id, 'landscape')),
  };
}
export type Landscape = ReturnType<typeof surveyLandscape>;

function paintSea(ctx: Surface, v: AtlasView): void {
  const water = ctx.createLinearGradient(0, 0, v.width * 0.8, v.height);
  water.addColorStop(0, '#144c72'); water.addColorStop(0.52, '#186b8a'); water.addColorStop(1, '#1b5879');
  ctx.fillStyle = water;
  ctx.fillRect(0, 0, v.width, v.height);
  const step = v.halfHeight * 2;
  const slope = v.halfHeight / v.halfWidth;
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = 'rgba(147,204,208,.16)';
  ctx.beginPath();
  for (const direction of [-1, 1]) {
    const phase = ((v.origin.y - direction * slope * v.origin.x + v.halfHeight) % step + step) % step;
    for (let y = phase - slope * v.width - step; y < v.height + slope * v.width + step; y += step) {
      ctx.moveTo(0, y); ctx.lineTo(v.width, y + direction * slope * v.width);
    }
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(181,226,223,.15)';
  ctx.beginPath();
  for (let y = 8; y < v.height; y += 14) {
    for (let x = (y * 17) % 89; x < v.width; x += 87) {
      const ripple = 2 + (x * 7 + y) % 9;
      ctx.moveTo(x, y); ctx.quadraticCurveTo(x + ripple / 2, y + 1.4, x + ripple, y);
    }
  }
  ctx.stroke();
}

function shorePath(view: AtlasView, scene: Landscape): Path2D {
  const path = new Path2D();
  for (const cell of scene.land) {
    const sides = scene.shores.get(cell.id)!;
    if (sides.some(Boolean)) path.addPath(shorePathForCell(view, project(view, cell.x, cell.y), sides));
  }
  return path;
}

function paintShores(ctx: Surface, view: AtlasView, scene: Landscape): void {
  const coast = shorePath(view, scene);
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const [width, color] of [[0.92, '#218998'], [0.55, '#3da7a4'], [0.32, '#76c3b4'], [0.17, '#e3ead3']] as const) {
    ctx.strokeStyle = color; ctx.lineWidth = view.halfWidth * width; ctx.stroke(coast);
  }
  ctx.translate(0, view.halfWidth * 0.07);
  ctx.strokeStyle = '#937651'; ctx.lineWidth = Math.max(1.5, view.halfWidth * 0.17); ctx.stroke(coast);
  ctx.restore();
}

function paintGround(ctx: Surface, v: AtlasView, scene: Landscape): void {
  for (const cell of scene.land) {
    const p = project(v, cell.x, cell.y);
    const n = scene.noise[cell.id];
    const dryness = (1 - cropWaterAvailability(cell)) * clamp(cell.agriculture);
    const hue = 70 + n * 9 + cell.fertility * 9 - dryness * 42;
    const light = 39 + cell.fertility * 13 + n * 6 - cell.elevation * 6 + dryness * 6;
    diamond(ctx, v, p);
    ctx.fillStyle = `hsl(${hue} 44% ${light}%)`;
    ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 0.9; ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(77,84,38,.22)'; ctx.lineWidth = 0.7; ctx.stroke();
    if (scene.shores.get(cell.id)!.some(Boolean)) {
      ctx.save(); ctx.clip();
      const beach = shorePathForCell(v, p, scene.shores.get(cell.id)!);
      ctx.strokeStyle = '#d2bd78'; ctx.lineWidth = v.halfWidth * 0.22; ctx.stroke(beach);
      ctx.restore();
    }
    if (cell.snowpackMm > 0) {
      // A dusting shows on the ground, with contrast left for deeper mountain packs.
      const cover = 0.4 * clamp(cell.snowpackMm / 50) + 0.55 * clamp(cell.snowpackMm / 570);
      ctx.fillStyle = `rgba(240,247,239,${cover})`; ctx.fill();
    }
    // Grass flecks inherit the seed, never the monthly random sequence.
    ctx.fillStyle = 'rgba(53,78,35,.23)';
    for (let j = 1; j <= 7; j++) {
      const u = (n * (j * 73 + 1)) % 0.78 - 0.39, w = (n * (j * 37 + 3)) % 0.78 - 0.39;
      const blade = project(v, cell.x + u, cell.y + w);
      ctx.fillRect(blade.x, blade.y, Math.max(1, v.halfWidth * 0.045), 1);
    }
  }
}

function shorePathForCell(v: AtlasView, p: Point, sides: boolean[]): Path2D {
  const path = new Path2D();
  const corners = [[0, -v.halfHeight], [v.halfWidth, 0], [0, v.halfHeight], [-v.halfWidth, 0]];
  sides.forEach((coast, index) => {
    if (!coast) return;
    const a = corners[index], b = corners[(index + 1) % 4];
    path.moveTo(p.x + a[0], p.y + a[1]); path.lineTo(p.x + b[0], p.y + b[1]);
  });
  return path;
}

function paintRivers(ctx: Surface, v: AtlasView, model: Model, scene: Landscape): void {
  ctx.lineCap = 'round';
  for (const id of scene.watershed.headwatersFirst) {
    const area = scene.watershed.drainageAreaKm2[id];
    if (area < 20) continue;
    const start = model.cells[id], next = model.cells[scene.watershed.downstream[id]];
    const a = project(v, start.x, start.y), b = project(v, next.x, next.y);
    if (next.biome === 'water') { b.x = (a.x + b.x) / 2; b.y = (a.y + b.y) / 2; }
    const bend = (scene.noise[id] - 0.5) * 0.38;
    const dx = b.x - a.x, dy = b.y - a.y;
    ctx.beginPath(); ctx.moveTo(a.x, a.y);
    ctx.bezierCurveTo(a.x + dx * 0.36 - bend * dy, a.y + dy * 0.36 + bend * dx,
      a.x + dx * 0.67 + bend * dy, a.y + dy * 0.67 - bend * dx, b.x, b.y);
    const channel = Math.max(1, Math.min(0.24, Math.sqrt(area) * 0.012) * v.halfWidth);
    ctx.strokeStyle = '#8c9059'; ctx.lineWidth = channel + 2; ctx.stroke();
    ctx.strokeStyle = '#a69d6a'; ctx.lineWidth = channel * 0.65; ctx.stroke();
    // Divide discharge by its catchment to express runoff depth (mm).
    // More runoff fills more of the existing channel.
    const depth = scene.riverM3[id] / (area * 1_000);
    if (depth <= 0) continue;
    const fullness = depth / (depth + 18);
    ctx.strokeStyle = `rgba(81,194,214,${0.32 + 0.68 * fullness})`;
    ctx.lineWidth = channel * (0.36 + 0.64 * fullness); ctx.stroke();
  }
}

function paintRoads(ctx: Surface, v: AtlasView, model: Model, edges: [number, number][]): void {
  const road = new Path2D();
  for (const [from, to] of edges) {
    const a = project(v, model.cells[from].x, model.cells[from].y);
    const b = project(v, model.cells[to].x, model.cells[to].y);
    road.moveTo(a.x, a.y); road.lineTo(b.x, b.y);
  }
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#73694b'; ctx.lineWidth = Math.max(2, v.halfWidth * 0.14); ctx.stroke(road);
  ctx.strokeStyle = '#d6c799'; ctx.lineWidth = Math.max(1, v.halfWidth * 0.085); ctx.stroke(road);
}

function objectFor(cell: Mapxel, scene: Landscape): [MapArtwork, number] | undefined {
  const feature = scene.features.get(cell.id), n = scene.noise[cell.id];
  if (feature) return [feature, feature === 'capital' ? 2.25 : feature === 'mill' ? 1.43 : 1.35];
  if (cell.biome === 'city') return ['cottages', 0.78 + n * 0.28];
  if (cell.biome === 'hill') {
    if (cell.elevation > 0.68 && n > 0.45) return ['ridge', 1.68 + n * 0.55];
    return n > 0.42 ? ['crag', 0.92 + n * 0.58] : ['spruce', 0.74];
  }
  if (cell.population > 275 && n < 0.48) return ['cottages', 0.70 + n * 0.4];
  if (cell.biome === 'forest' && n < 0.70) return [n < 0.31 ? 'spruce' : 'grove', 0.85 + n * 0.34];
  if (cell.agriculture > 0.30 && n < 0.80) return [n < 0.4 ? 'wheat' : 'crops', 0.88];
  if (n > 0.86) return ['grove', 0.5 + n * 0.22];
  return undefined;
}

export function paintCountry(ctx: Surface, v: AtlasView, model: Model, scene: Landscape): void {
  paintSea(ctx, v);
  paintShores(ctx, v, scene);
  paintGround(ctx, v, scene);
  // Flat crop plots sit beneath roads and rivers. Trees and rooftops occlude them.
  const objects: { kind: MapArtwork; ground: Point; width: number }[] = [];
  for (const cell of scene.land) {
    const object = objectFor(cell, scene);
    if (!object) continue;
    const [kind, scale] = object;
    const p = project(v, cell.x, cell.y), width = 2 * v.halfWidth * scale;
    if (kind === 'wheat' || kind === 'crops') {
      ctx.globalAlpha = 1 - clamp(cell.snowpackMm / 48);
      paintField(ctx, kind, p, width, 1 - cropWaterAvailability(cell));
      ctx.globalAlpha = 1;
    } else objects.push({ kind, ground: p, width });
  }
  paintRivers(ctx, v, model, scene);
  if (model.society === 'agrarian') {
    // Traffic from earlier months wears a track into the terrain. An unused track gradually fades.
    for (const route of Object.values(model.grainRoutes ?? {})) {
      if (route.recentFreightKg < 1) continue;
      const traffic = Math.min(1, route.recentFreightKg / (FOOTPATH_KG_PER_MONTH * 3));
      ctx.globalAlpha = 0.18 + 0.82 * traffic;
      paintRoads(ctx, v, model, [[route.a, route.b]]);
    }
    ctx.globalAlpha = 1;
  } else paintRoads(ctx, v, model, scene.roads);
  for (const object of objects) paintObject(ctx, object.kind, object.ground, object.width);
}
