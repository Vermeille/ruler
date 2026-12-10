import atlasUrl from '../assets/map/isometric-landscape.webp?url';
import type { Point } from './isometric';

// Alpha bounds in the 1536 × 1024 master. Each footprint is anchored to the ground.
const artwork = {
  ridge: [9, 37, 368, 282], crag: [405, 77, 350, 217],
  spruce: [795, 40, 327, 274], grove: [1169, 53, 354, 251],
  cottages: [9, 361, 364, 294], town: [392, 362, 369, 301],
  capital: [776, 353, 368, 315], mill: [1166, 355, 362, 309],
  wheat: [7, 750, 372, 199], crops: [392, 755, 370, 194],
  harbor: [781, 728, 359, 244], hospital: [1159, 728, 369, 251],
} as const;
export type MapArtwork = keyof typeof artwork;
type FieldArtwork = 'wheat' | 'crops';

let atlas: HTMLImageElement | undefined;
const listeners = new Set<() => void>();
const dryFields = new Map<string, HTMLCanvasElement>();
export function onLandscapeReady(callback: () => void): () => void {
  if (!atlas) {
    atlas = new Image();
    atlas.decoding = 'async';
    atlas.onload = () => { for (const listener of listeners) listener(); listeners.clear(); };
    atlas.src = atlasUrl;
  }
  if (atlas.complete && atlas.naturalWidth) queueMicrotask(callback);
  else listeners.add(callback);
  return () => listeners.delete(callback);
}

export function paintObject(ctx: CanvasRenderingContext2D, kind: MapArtwork, ground: Point, width: number): void {
  if (!atlas?.complete || !atlas.naturalWidth) return;
  const [x, y, w, h] = artwork[kind];
  const height = width * h / w;
  ctx.drawImage(atlas, x, y, w, h, ground.x - width / 2, ground.y - height + width * 0.20, width, height);
}

export function paintField(ctx: CanvasRenderingContext2D, kind: FieldArtwork, ground: Point, width: number, dryness: number): void {
  if (!atlas?.complete || !atlas.naturalWidth) return;
  const level = Math.round(dryness * 6);
  if (level === 0) {
    paintObject(ctx, kind, ground, width);
    return;
  }
  const [x, y, w, h] = artwork[kind];
  const key = `${kind}:${level}`;
  // Cache the small set of tints so painting a large country does not apply
  // a separate and expensive canvas filter for every parcel.
  let sprite = dryFields.get(key);
  if (!sprite) {
    sprite = document.createElement('canvas');
    sprite.width = w;
    sprite.height = h;
    const surface = sprite.getContext('2d')!;
    const stress = level / 6;
    surface.filter = `sepia(${stress}) saturate(${1 + stress * 0.65}) brightness(${1 - stress * 0.22})`;
    surface.drawImage(atlas, x, y, w, h, 0, 0, w, h);
    dryFields.set(key, sprite);
  }
  const height = width * h / w;
  ctx.drawImage(sprite, ground.x - width / 2, ground.y - height + width * 0.20, width, height);
}
