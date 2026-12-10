import type { DeepReadonly, Mapxel, Model } from './types';
import { MAPXEL_AREA_KM2, metres, runoffVolume } from './units';

/** Vertical scale of this fictional temperate island's normalized relief. */
export function elevationMetres(cell: Pick<Mapxel, 'biome' | 'elevation'>) {
  return metres(cell.biome === 'water' ? 0 : Math.round(2_400 * cell.elevation ** 2));
}

export interface Watershed {
  downstream: Int32Array;
  drainageAreaKm2: Float64Array;
  headwatersFirst: number[];
}

/** Route each land cell to the sea via its lowest spill elevation. Flat lake
 * surfaces drain toward the outlet in discovery order, so rivers never loop.
 * The four cardinal edges match the geographical grid. */
export function buildWatershed(model: Pick<DeepReadonly<Model>, 'cells' | 'width' | 'height'>): Watershed {
  const { cells, width, height } = model;
  const downstream = new Int32Array(cells.length).fill(-1);
  const visited = new Uint8Array(cells.length);
  const levels: number[][] = [[]];
  const visitedLand: number[] = [];
  for (const cell of cells) {
    if (cell.biome !== 'water') continue;
    levels[0].push(cell.id);
    visited[cell.id] = 1;
  }
  for (let level = 0; level < levels.length; level++) {
    const queue = levels[level];
    if (!queue) continue;
    for (let next = 0; next < queue.length; next++) {
      const id = queue[next], cell = cells[id];
      if (cell.biome !== 'water') visitedLand.push(id);
      const neighbors = [
        cell.x > 0 ? id - 1 : -1, cell.y > 0 ? id - width : -1,
        cell.x + 1 < width ? id + 1 : -1, cell.y + 1 < height ? id + width : -1,
      ];
      for (const neighbor of neighbors) {
        if (neighbor < 0 || visited[neighbor]) continue;
        visited[neighbor] = 1;
        downstream[neighbor] = id;
        const spill = Math.max(level, elevationMetres(cells[neighbor]));
        (levels[spill] ??= []).push(neighbor);
      }
    }
  }
  const headwatersFirst = visitedLand.reverse();
  const drainageAreaKm2 = new Float64Array(cells.length);
  for (const id of headwatersFirst) {
    drainageAreaKm2[id] += MAPXEL_AREA_KM2;
    drainageAreaKm2[downstream[id]] += drainageAreaKm2[id];
  }
  return { downstream, drainageAreaKm2, headwatersFirst };
}

/** Water passing each reach during the month, in m³. Only mouths can be
 * summed for a national discharge; interior reaches include upstream flow. */
export function riverVolumesM3(cells: DeepReadonly<Mapxel[]>, watershed: Watershed): Float64Array {
  const volume = new Float64Array(cells.length);
  for (const id of watershed.headwatersFirst) {
    volume[id] += runoffVolume(cells[id].runoffMm);
    volume[watershed.downstream[id]] += volume[id];
  }
  return volume;
}
