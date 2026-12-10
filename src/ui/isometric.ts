import type { Mapxel } from '../sim/types';

export interface Point { x: number; y: number }
export interface AtlasView {
  origin: Point;
  halfWidth: number;
  halfHeight: number;
  width: number;
  height: number;
}

/** Tile centers have integral map coordinates; the four corners are shared
 * by adjacent mapxels. The camera has no effect on simulation distances. */
export function fitCountry(land: readonly Mapxel[], width: number, height: number, zoom: number, pan: Point): AtlasView {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const cell of land) {
    left = Math.min(left, cell.x - cell.y - 1);
    right = Math.max(right, cell.x - cell.y + 1);
    top = Math.min(top, cell.x + cell.y - 1);
    bottom = Math.max(bottom, cell.x + cell.y + 1);
  }
  const aspect = 0.56;
  const halfWidth = Math.max(1, Math.min(width * 0.94 / (right - left), height * 0.92 / ((bottom - top) * aspect + 2.1))) * zoom;
  const halfHeight = halfWidth * aspect;
  return {
    width, height, halfWidth, halfHeight,
    origin: {
      x: width / 2 - (left + right) * 0.5 * halfWidth + pan.x * halfWidth,
      y: height / 2 - (top + bottom) * 0.5 * halfHeight + (0.85 + pan.y) * halfWidth,
    },
  };
}

export function project(view: AtlasView, x: number, y: number): Point {
  return { x: view.origin.x + (x - y) * view.halfWidth, y: view.origin.y + (x + y) * view.halfHeight };
}

export function tileAt(view: AtlasView, screen: Point): Point {
  const across = (screen.x - view.origin.x) / view.halfWidth;
  const down = (screen.y - view.origin.y) / view.halfHeight;
  return { x: Math.floor((down + across + 1) / 2), y: Math.floor((down - across + 1) / 2) };
}

export function diamond(ctx: CanvasRenderingContext2D, view: AtlasView, p: Point): void {
  ctx.beginPath();
  ctx.moveTo(p.x, p.y - view.halfHeight);
  ctx.lineTo(p.x + view.halfWidth, p.y);
  ctx.lineTo(p.x, p.y + view.halfHeight);
  ctx.lineTo(p.x - view.halfWidth, p.y);
  ctx.closePath();
}
