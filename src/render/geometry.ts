export const BOARD_CANVAS_SIZE = 1400;
export const BOARD_MARGIN = 20;
export const CORNER_SIZE = 176;
export const SIDE_TILE_WIDTH = 112; // 176 + 9 * 112 + 176 = 1360 = 1400 - 2 * 20
export const SIDE_TILE_DEPTH = CORNER_SIZE;
export const CENTER_ORIGIN = BOARD_MARGIN + CORNER_SIZE;
export const CENTER_SIZE = BOARD_CANVAS_SIZE - 2 * CENTER_ORIGIN; // 1008
export const COLOR_BAND_THICKNESS = 34;

export type TileSide = "corner" | "bottom" | "left" | "top" | "right";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TileGeometry {
  position: number;
  side: TileSide;
  rect: Rect;
  /** Inward-facing color band rect (null for non-company spaces & corners). */
  bandRect: Rect | null;
  /** Safe upright content rect (excludes color band). */
  bodyRect: Rect;
}

/**
 * Returns pixel geometry for any board position (0..39), clockwise starting bottom-right (#0 GO).
 */
export function getTileGeometry(position: number): TileGeometry {
  const innerEnd = BOARD_CANVAS_SIZE - BOARD_MARGIN; // 1380

  if (position === 0) {
    const rect = { x: innerEnd - CORNER_SIZE, y: innerEnd - CORNER_SIZE, w: CORNER_SIZE, h: CORNER_SIZE };
    return { position, side: "corner", rect, bandRect: null, bodyRect: rect };
  }
  if (position === 10) {
    const rect = { x: BOARD_MARGIN, y: innerEnd - CORNER_SIZE, w: CORNER_SIZE, h: CORNER_SIZE };
    return { position, side: "corner", rect, bandRect: null, bodyRect: rect };
  }
  if (position === 20) {
    const rect = { x: BOARD_MARGIN, y: BOARD_MARGIN, w: CORNER_SIZE, h: CORNER_SIZE };
    return { position, side: "corner", rect, bandRect: null, bodyRect: rect };
  }
  if (position === 30) {
    const rect = { x: innerEnd - CORNER_SIZE, y: BOARD_MARGIN, w: CORNER_SIZE, h: CORNER_SIZE };
    return { position, side: "corner", rect, bandRect: null, bodyRect: rect };
  }

  // Bottom row: 1..9 (right to left)
  if (position >= 1 && position <= 9) {
    const idx = position - 1;
    const x = innerEnd - CORNER_SIZE - (idx + 1) * SIDE_TILE_WIDTH;
    const y = innerEnd - SIDE_TILE_DEPTH;
    const rect = { x, y, w: SIDE_TILE_WIDTH, h: SIDE_TILE_DEPTH };
    const bandRect = { x, y, w: SIDE_TILE_WIDTH, h: COLOR_BAND_THICKNESS };
    const bodyRect = { x, y: y + COLOR_BAND_THICKNESS, w: SIDE_TILE_WIDTH, h: SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS };
    return { position, side: "bottom", rect, bandRect, bodyRect };
  }

  // Left column: 11..19 (bottom to top)
  if (position >= 11 && position <= 19) {
    const idx = position - 11;
    const x = BOARD_MARGIN;
    const y = innerEnd - CORNER_SIZE - (idx + 1) * SIDE_TILE_WIDTH;
    const rect = { x, y, w: SIDE_TILE_DEPTH, h: SIDE_TILE_WIDTH };
    const bandRect = { x: x + SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS, y, w: COLOR_BAND_THICKNESS, h: SIDE_TILE_WIDTH };
    const bodyRect = { x, y, w: SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS, h: SIDE_TILE_WIDTH };
    return { position, side: "left", rect, bandRect, bodyRect };
  }

  // Top row: 21..29 (left to right)
  if (position >= 21 && position <= 29) {
    const idx = position - 21;
    const x = BOARD_MARGIN + CORNER_SIZE + idx * SIDE_TILE_WIDTH;
    const y = BOARD_MARGIN;
    const rect = { x, y, w: SIDE_TILE_WIDTH, h: SIDE_TILE_DEPTH };
    const bandRect = { x, y: y + SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS, w: SIDE_TILE_WIDTH, h: COLOR_BAND_THICKNESS };
    const bodyRect = { x, y, w: SIDE_TILE_WIDTH, h: SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS };
    return { position, side: "top", rect, bandRect, bodyRect };
  }

  // Right column: 31..39 (top to bottom)
  const idx = position - 31;
  const x = innerEnd - SIDE_TILE_DEPTH;
  const y = BOARD_MARGIN + CORNER_SIZE + idx * SIDE_TILE_WIDTH;
  const rect = { x, y, w: SIDE_TILE_DEPTH, h: SIDE_TILE_WIDTH };
  const bandRect = { x, y, w: COLOR_BAND_THICKNESS, h: SIDE_TILE_WIDTH };
  const bodyRect = { x: x + COLOR_BAND_THICKNESS, y, w: SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS, h: SIDE_TILE_WIDTH };
  return { position, side: "right", rect, bandRect, bodyRect };
}

/** Computes crisp, non-overlapping anchor points for 1-5 player tokens inside a tile. */
export function getTokenAnchors(geom: TileGeometry, count: number): Array<{ x: number; y: number }> {
  const b = geom.bodyRect;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  if (count <= 1) return [{ x: cx, y: cy }];
  const dx = Math.min(24, b.w * 0.24);
  const dy = Math.min(22, b.h * 0.22);
  if (count === 2) {
    return [
      { x: cx - dx * 0.75, y: cy },
      { x: cx + dx * 0.75, y: cy },
    ];
  }
  if (count === 3) {
    return [
      { x: cx, y: cy - dy * 0.75 },
      { x: cx - dx * 0.8, y: cy + dy * 0.65 },
      { x: cx + dx * 0.8, y: cy + dy * 0.65 },
    ];
  }
  if (count === 4) {
    return [
      { x: cx - dx * 0.75, y: cy - dy * 0.65 },
      { x: cx + dx * 0.75, y: cy - dy * 0.65 },
      { x: cx - dx * 0.75, y: cy + dy * 0.65 },
      { x: cx + dx * 0.75, y: cy + dy * 0.65 },
    ];
  }
  return [
    { x: cx - dx * 0.8, y: cy - dy * 0.7 },
    { x: cx + dx * 0.8, y: cy - dy * 0.7 },
    { x: cx, y: cy },
    { x: cx - dx * 0.8, y: cy + dy * 0.7 },
    { x: cx + dx * 0.8, y: cy + dy * 0.7 },
  ];
}
