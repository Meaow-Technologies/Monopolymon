import { getSpace } from "../engine/index.js";
import { BOARD_TYPE } from "./tokens.js";

export const BOARD_CANVAS_SIZE = 1600;
export const BOARD_MARGIN = 16;
export const CORNER_SIZE = 222;
export const SIDE_TILE_WIDTH = 124.8888889; // exact: 222 + 9 * 124.88889 + 222 = 1568 = 1600 - 32
export const SIDE_TILE_DEPTH = CORNER_SIZE;
export const CENTER_ORIGIN = BOARD_MARGIN + CORNER_SIZE;
export const CENTER_SIZE = BOARD_CANVAS_SIZE - 2 * CENTER_ORIGIN; // 1124
/** Group band thickness at the inner edge of every company tile. */
export const COLOR_BAND_THICKNESS = 48;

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

export interface TokenAnchor {
  x: number;
  y: number;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Returns pixel geometry for any board position (0..39), clockwise starting bottom-right (#0 GO).
 * The 1600x1600 proportions keep tiles readable inside Discord embeds.
 */
export function getTileGeometry(position: number): TileGeometry {
  const innerEnd = BOARD_CANVAS_SIZE - BOARD_MARGIN; // 1584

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
    const x = Math.round(innerEnd - CORNER_SIZE - (idx + 1) * SIDE_TILE_WIDTH);
    const xNext = Math.round(innerEnd - CORNER_SIZE - idx * SIDE_TILE_WIDTH);
    const w = xNext - x;
    const y = innerEnd - SIDE_TILE_DEPTH;
    const rect = { x, y, w, h: SIDE_TILE_DEPTH };
    const bandRect = { x, y, w, h: COLOR_BAND_THICKNESS };
    const bodyRect = { x, y: y + COLOR_BAND_THICKNESS, w, h: SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS };
    return { position, side: "bottom", rect, bandRect, bodyRect };
  }

  // Left column: 11..19 (bottom to top)
  if (position >= 11 && position <= 19) {
    const idx = position - 11;
    const y = Math.round(innerEnd - CORNER_SIZE - (idx + 1) * SIDE_TILE_WIDTH);
    const yNext = Math.round(innerEnd - CORNER_SIZE - idx * SIDE_TILE_WIDTH);
    const h = yNext - y;
    const x = BOARD_MARGIN;
    const rect = { x, y, w: SIDE_TILE_DEPTH, h };
    const bandRect = { x: x + SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS, y, w: COLOR_BAND_THICKNESS, h };
    const bodyRect = { x, y, w: SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS, h };
    return { position, side: "left", rect, bandRect, bodyRect };
  }

  // Top row: 21..29 (left to right)
  if (position >= 21 && position <= 29) {
    const idx = position - 21;
    const x = Math.round(BOARD_MARGIN + CORNER_SIZE + idx * SIDE_TILE_WIDTH);
    const xNext = Math.round(BOARD_MARGIN + CORNER_SIZE + (idx + 1) * SIDE_TILE_WIDTH);
    const w = xNext - x;
    const y = BOARD_MARGIN;
    const rect = { x, y, w, h: SIDE_TILE_DEPTH };
    const bandRect = { x, y: y + SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS, w, h: COLOR_BAND_THICKNESS };
    const bodyRect = { x, y, w, h: SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS };
    return { position, side: "top", rect, bandRect, bodyRect };
  }

  // Right column: 31..39 (top to bottom)
  const idx = position - 31;
  const y = Math.round(BOARD_MARGIN + CORNER_SIZE + idx * SIDE_TILE_WIDTH);
  const yNext = Math.round(BOARD_MARGIN + CORNER_SIZE + (idx + 1) * SIDE_TILE_WIDTH);
  const h = yNext - y;
  const x = innerEnd - SIDE_TILE_DEPTH;
  const rect = { x, y, w: SIDE_TILE_DEPTH, h };
  const bandRect = { x, y, w: COLOR_BAND_THICKNESS, h };
  const bodyRect = { x: x + COLOR_BAND_THICKNESS, y, w: SIDE_TILE_DEPTH - COLOR_BAND_THICKNESS, h };
  return { position, side: "right", rect, bandRect, bodyRect };
}

// ---------------------------------------------------------------------------
// Tile content layouts (shared by the renderer and the token-overlap tests)
// ---------------------------------------------------------------------------

/** Token diameter per count: 48 for 1-3 players, 36 for 4-5. */
export function getTokenDiameter(count: number): number {
  return count <= 3 ? BOARD_TYPE.tokenDiameter : BOARD_TYPE.tokenDiameterDense;
}

/** True for tiles oriented vertically (top/bottom rows). */
export function isVerticalSide(side: TileSide): boolean {
  return side === "top" || side === "bottom";
}

/** Returns the outer-edge anchor coordinate helper for a tile. */
function outerX(geom: TileGeometry): { xOf: (fromOuter: number) => number; innerSign: 1 | -1 } {
  const b = geom.bodyRect;
  if (geom.side === "left") {
    // outer edge = left; inner edge (band) = right
    return { xOf: (d) => b.x + d, innerSign: 1 };
  }
  // side === "right": outer edge = right; inner edge (band) = left
  return { xOf: (d) => b.x + b.w - d, innerSign: -1 };
}

function outerY(geom: TileGeometry): (fromOuter: number) => number {
  const b = geom.bodyRect;
  if (geom.side === "top") {
    return (d) => b.y + d;
  }
  return (d) => b.y + b.h - d;
}

export interface CompanyTileLayout {
  /** Single-line company name box. */
  name: { cx: number; cy: number; maxWidth: number; box: Rect };
  /** 112x38 price pill. */
  price: Rect;
  /** Owner seal chip at the outer corner. */
  seal: { cx: number; cy: number; r: number };
  tokens: { diameter: number; anchors: TokenAnchor[] };
  /** First anchor row is on the band side for dense token clusters. */
  tokenLane: Rect;
}

/** Layout for a company tile for `count` tokens (1..5). */
export function getCompanyTileLayout(geom: TileGeometry, count: number): CompanyTileLayout {
  const b = geom.bodyRect;
  const t = geom.rect;
  const diameter = getTokenDiameter(count);
  const sealR = BOARD_TYPE.ownerSeal / 2;
  const anchorList: TokenAnchor[] = [];

  if (isVerticalSide(geom.side)) {
    const yOf = outerY(geom);
    const cx = t.x + t.w / 2;
    const nameCy = count >= 3 ? yOf(103) : yOf(155);
    // Price pill spans 46..84 from the outer edge; rect y depends on which side is outer.
    const price: Rect = {
      x: cx - BOARD_TYPE.pricePillWidth / 2,
      y: geom.side === "top" ? b.y + 46 : b.y + b.h - 84,
      w: BOARD_TYPE.pricePillWidth,
      h: BOARD_TYPE.pricePillHeight,
    };
    const seal = {
      cx: t.x + sealR + 4,
      cy: geom.side === "top" ? b.y + sealR + 2 : b.y + b.h - sealR - 2,
      r: sealR,
    };

    if (count === 1) {
      anchorList.push({ x: cx, y: yOf(112) });
    } else if (count === 2) {
      anchorList.push({ x: cx - 26, y: yOf(112) }, { x: cx + 26, y: yOf(112) });
    } else if (count === 3) {
      // 2 tokens on the band-side row, 1 in the lane below it.
      anchorList.push(
        { x: cx - 26, y: yOf(198) },
        { x: cx + 26, y: yOf(198) },
        { x: cx, y: yOf(146) },
      );
    } else if (count === 4) {
      anchorList.push(
        { x: cx - 20, y: yOf(182) },
        { x: cx + 20, y: yOf(182) },
        { x: cx - 20, y: yOf(142) },
        { x: cx + 20, y: yOf(142) },
      );
    } else {
      anchorList.push(
        { x: cx - 40, y: yOf(182) },
        { x: cx, y: yOf(182) },
        { x: cx + 40, y: yOf(182) },
        { x: cx - 20, y: yOf(142) },
        { x: cx + 20, y: yOf(142) },
      );
    }

    return {
      name: {
        cx,
        cy: nameCy,
        maxWidth: t.w - 8,
        box: { x: cx - (t.w - 8) / 2, y: nameCy - 17, w: t.w - 8, h: 34 },
      },
      price,
      seal,
      tokens: { diameter, anchors: anchorList },
      tokenLane: {
        x: cx - 58,
        y: count >= 3 ? yOf(210) : yOf(136),
        w: 116,
        h: count >= 3 ? 88 : 48,
      },
    };
  }

  // Side tiles (left/right): name on top, token lane in the middle, price + seal along the bottom.
  const { xOf, innerSign } = outerX(geom);
  const cx = b.x + b.w / 2;
  const nameCy = b.y + 14;
  const price: Rect = {
    x: Math.min(xOf(170), xOf(58)),
    y: b.y + b.h - 4 - BOARD_TYPE.pricePillHeight,
    w: BOARD_TYPE.pricePillWidth,
    h: BOARD_TYPE.pricePillHeight,
  };
  const seal = { cx: xOf(sealR + 3), cy: b.y + b.h - 3 - sealR, r: sealR };
  const laneY = b.y + 55;

  if (count === 1) {
    anchorList.push({ x: cx, y: laneY });
  } else if (count === 2) {
    anchorList.push({ x: cx - 26, y: laneY }, { x: cx + 26, y: laneY });
  } else if (count === 3) {
    anchorList.push(
      { x: cx - 52, y: laneY },
      { x: cx, y: laneY },
      { x: cx + 52, y: laneY },
    );
  } else if (count === 4) {
    anchorList.push(
      { x: cx - 60, y: laneY },
      { x: cx - 20, y: laneY },
      { x: cx + 20, y: laneY },
      { x: cx + 60, y: laneY },
    );
  } else {
    // 5 tokens: single row shifted 11px toward the band so it never leaves the tile.
    const shift = 11 * innerSign;
    anchorList.push(
      { x: cx + shift - 80, y: laneY },
      { x: cx + shift - 40, y: laneY },
      { x: cx + shift, y: laneY },
      { x: cx + shift + 40, y: laneY },
      { x: cx + shift + 80, y: laneY },
    );
  }

  return {
    name: {
      cx,
      cy: nameCy,
      maxWidth: b.w - 10,
      box: { x: b.x + 4, y: b.y, w: b.w - 8, h: 30 },
    },
    price,
    seal,
    tokens: { diameter, anchors: anchorList },
    tokenLane: { x: b.x, y: b.y + 31, w: b.w, h: 48 },
  };
}

export interface SymbolTileLayout {
  mark: { cx: number; cy: number; size: number; box: Rect };
  label: { cx: number; cy: number; box: Rect };
  tokens: { diameter: number; anchors: TokenAnchor[] };
  hero?: { cx: number; cy: number; box: Rect };
  name?: { cx: number; cy: number; box: Rect };
  amount?: { cx: number; cy: number; box: Rect };
}

/** Layout for Chance / Tax tiles (no color band; full tile available). */
export function getSpecialTileLayout(geom: TileGeometry, count: number): SymbolTileLayout {
  const t = geom.rect;
  const diameter = getTokenDiameter(count);
  const anchors: TokenAnchor[] = [];
  const kind = getSpace(geom.position).kind;

  const pushRow = (cx: number, cy: number, xs: number[]): void => {
    for (const dx of xs) anchors.push({ x: cx + dx, y: cy });
  };

  if (isVerticalSide(geom.side)) {
    const cx = t.x + t.w / 2;
    const isTax = kind === "tax";
    const markSize = isTax ? BOARD_TYPE.taxHero : BOARD_TYPE.chanceMark;
    const markCy = isTax ? t.y + 36 : t.y + 58;
    const labelCy = isTax ? t.y + 68 : t.y + 98;
    const amountCy = t.y + 98;

    if (count <= 2) {
      pushRow(cx, t.y + 164, count === 1 ? [0] : [-26, 26]);
    } else if (count === 3) {
      pushRow(cx, t.y + 142, [-26, 26]);
      pushRow(cx, t.y + 194, [0]);
    } else if (count === 4) {
      pushRow(cx, t.y + 154, [-20, 20]);
      pushRow(cx, t.y + 194, [-20, 20]);
    } else {
      pushRow(cx, t.y + 154, [-40, 0, 40]);
      pushRow(cx, t.y + 194, [-20, 20]);
    }

    return {
      mark: {
        cx,
        cy: markCy,
        size: markSize,
        box: { x: cx - 40, y: markCy - markSize / 2 - 6, w: 80, h: markSize + 12 },
      },
      label: {
        cx,
        cy: labelCy,
        box: { x: cx - (t.w - 6) / 2, y: labelCy - 16, w: t.w - 6, h: 32 },
      },
      tokens: { diameter, anchors },
      ...(isTax
        ? {
            name: {
              cx,
              cy: labelCy,
              box: { x: cx - (t.w - 6) / 2, y: labelCy - 15, w: t.w - 6, h: 30 },
            },
            amount: {
              cx,
              cy: amountCy,
              box: { x: cx - (t.w - 8) / 2, y: amountCy - 18, w: t.w - 8, h: 36 },
            },
          }
        : {}),
    };
  }

  // Side chance/tax tiles: copy column on the left, token lane on the right whose width
  // depends on the token count. With no tokens the copy is centred across the whole tile
  // (no empty reserved half); 1-2 tokens stack vertically so the copy keeps a wide column.
  const isTax = kind === "tax";
  const contentLeft = t.x + 4;
  let contentWidth: number;
  let tokenCx: number;
  if (count === 0) {
    contentWidth = t.w - 8;
    tokenCx = t.x + t.w - 30; // unused (no anchors), kept well-defined
  } else if (count <= 2) {
    contentWidth = 138;
    tokenCx = t.x + 170;
  } else if (count === 3) {
    contentWidth = 110;
    tokenCx = t.x + 168;
  } else if (count === 4) {
    contentWidth = 130;
    tokenCx = t.x + 176;
  } else {
    contentWidth = 128;
    tokenCx = t.x + 174;
  }
  const contentCx = contentLeft + contentWidth / 2;
  const tokenCy = t.y + t.h / 2;
  const markCy = isTax ? t.y + 28 : t.y + 38;
  const labelCy = isTax ? t.y + 62 : t.y + 88;
  const amountCy = t.y + 96;

  if (count === 1) {
    anchors.push({ x: tokenCx, y: tokenCy });
  } else if (count === 2) {
    // Stacked vertically: keeps the lane 48px wide so the copy column stays wide.
    anchors.push({ x: tokenCx, y: tokenCy - 26 }, { x: tokenCx, y: tokenCy + 26 });
  } else if (count === 3) {
    // 2 over 1, right-aligned lane (leftmost circle edge = tokenCx - 50 = t.x + 118).
    anchors.push(
      { x: tokenCx - 26, y: tokenCy - 26 },
      { x: tokenCx + 26, y: tokenCy - 26 },
      { x: tokenCx, y: tokenCy + 26 },
    );
  } else if (count === 4) {
    // 2x2 grid (36px tokens, 40px pitch): lane is 76px wide.
    anchors.push(
      { x: tokenCx - 20, y: tokenCy - 20 },
      { x: tokenCx + 20, y: tokenCy - 20 },
      { x: tokenCx - 20, y: tokenCy + 20 },
      { x: tokenCx + 20, y: tokenCy + 20 },
    );
  } else if (count === 5) {
    // 2 columns x 3 rows (36px tokens, 40px pitch); spans y 4..120 inside the 124.9px tile.
    anchors.push(
      { x: tokenCx - 20, y: tokenCy - 40 },
      { x: tokenCx + 20, y: tokenCy - 40 },
      { x: tokenCx - 20, y: tokenCy },
      { x: tokenCx + 20, y: tokenCy },
      { x: tokenCx - 20, y: tokenCy + 40 },
    );
  }

  const markW = isTax ? 96 : 80;
  return {
    mark: {
      cx: contentCx,
      cy: markCy,
      size: isTax ? BOARD_TYPE.taxHero : BOARD_TYPE.chanceMark,
      box: { x: contentCx - markW / 2, y: markCy - 24, w: markW, h: 48 },
    },
    label: {
      cx: contentCx,
      cy: labelCy,
      box: { x: contentLeft, y: labelCy - 16, w: contentWidth, h: 32 },
    },
    tokens: { diameter, anchors },
    ...(isTax
      ? {
          name: {
            cx: contentCx,
            cy: labelCy,
            box: { x: contentLeft, y: labelCy - 15, w: contentWidth, h: 30 },
          },
          amount: {
            cx: contentCx,
            cy: amountCy,
            box: { x: contentLeft, y: amountCy - 18, w: contentWidth, h: 36 },
          },
        }
      : {}),
  };
}

/** Corner content vertical slots (relative to the corner tile's top-left). */
export const CORNER_CONTENT = {
  go: { heroCy: 46, arrowY: 98, arrowHalfWidth: 52, sublineCy: 134 },
  jail: { bars: { x: 67, y: 8, w: 88, h: 64 }, jailCy: 101, sublineCy: 133 },
  casino: { circleCy: 52, circleR: 47, heroCy: 54, labelCy: 126 },
  goToJail: { iconCy: 40, iconSize: 58, line1Cy: 86, line2Cy: 120 },
  tokenRowCy: 184,
} as const;

export interface CornerTileLayout {
  tokens: { diameter: number; anchors: TokenAnchor[] };
}

/** Token anchors for corner tiles: one row near the outer/bottom strip. */
export function getCornerTokenAnchors(geom: TileGeometry, count: number): TokenAnchor[] {
  const t = geom.rect;
  const cx = t.x + t.w / 2;
  const cy = t.y + CORNER_CONTENT.tokenRowCy;
  if (count <= 1) return [{ x: cx, y: cy }];
  if (count === 2) return [
    { x: cx - 26, y: cy },
    { x: cx + 26, y: cy },
  ];
  if (count === 3) return [
    { x: cx - 52, y: cy },
    { x: cx, y: cy },
    { x: cx + 52, y: cy },
  ];
  if (count === 4) return [
    { x: cx - 60, y: cy },
    { x: cx - 20, y: cy },
    { x: cx + 20, y: cy },
    { x: cx + 60, y: cy },
  ];
  return [
    { x: cx - 80, y: cy },
    { x: cx - 40, y: cy },
    { x: cx, y: cy },
    { x: cx + 40, y: cy },
    { x: cx + 80, y: cy },
  ];
}

/** Computes crisp, non-overlapping token anchors for 1-5 players on any tile. */
export function getTokenAnchors(geom: TileGeometry, count: number): TokenAnchor[] {
  const n = Math.max(1, Math.min(5, Math.round(count)));
  if (geom.side === "corner") return getCornerTokenAnchors(geom, n);
  const kind = getSpace(geom.position).kind;
  if (kind === "company") return getCompanyTileLayout(geom, n).tokens.anchors;
  return getSpecialTileLayout(geom, n).tokens.anchors;
}

/**
 * Rectangles (text/glyph boxes) that tokens must never overlap for this tile.
 *
 * Band glyphs/level badges are intentionally NOT excluded on company tiles: dense token
 * clusters (3+ on top/bottom tiles, 5 on side tiles) sit on the band so they stay clear of
 * name, price, seal and corner copy — a token may cover the band glyph/level on those
 * tiles. 1-2 token layouts never touch the band. The policy is guarded by the
 * "band overlap policy" test in tests/design_tokens.test.ts; do not add band rects here
 * without redesigning the dense-cluster layouts.
 */
export function getTokenExclusionRects(geom: TileGeometry, count = 1): Rect[] {
  const t = geom.rect;
  const kind = getSpace(geom.position).kind;

  if (kind === "company") {
    const layout = getCompanyTileLayout(geom, Math.max(1, count));
    const seal = layout.seal;
    return [
      layout.name.box,
      layout.price,
      { x: seal.cx - seal.r, y: seal.cy - seal.r, w: seal.r * 2, h: seal.r * 2 },
    ];
  }

  if (kind === "chance" || kind === "tax") {
    const layout = getSpecialTileLayout(geom, Math.max(0, Math.min(5, Math.round(count))));
    const rects: Rect[] = [layout.mark.box, layout.label.box];
    if (kind === "tax") {
      if (layout.name) rects.push(layout.name.box);
      if (layout.amount) rects.push(layout.amount.box);
    }
    return rects;
  }

  // Corner tiles
  const x = t.x;
  const y = t.y;
  const C = CORNER_CONTENT;
  if (kind === "go") {
    return [
      { x: x + 20, y: y + 10, w: 182, h: 78 }, // GO hero
      { x: x + 24, y: y + C.go.arrowY - 16, w: 174, h: 32 }, // arrow
      { x: x + 8, y: y + C.go.sublineCy - 17, w: 206, h: 34 }, // COLLECT $2,000
    ];
  }
  if (kind === "jail") {
    const bars = C.jail.bars;
    return [
      { x: x + bars.x - 4, y: y + bars.y - 4, w: bars.w + 8, h: bars.h + 8 },
      { x: x + 28, y: y + C.jail.jailCy - 27, w: 166, h: 50 }, // JAIL
      { x: x + 8, y: y + C.jail.sublineCy - 15, w: 206, h: 30 }, // JUST VISITING
    ];
  }
  if (kind === "casino") {
    return [
      {
        x: x + 111 - C.casino.circleR - 2,
        y: y + C.casino.circleCy - C.casino.circleR - 2,
        w: C.casino.circleR * 2 + 4,
        h: C.casino.circleR * 2 + 4,
      },
      { x: x + 28, y: y + C.casino.labelCy - 23, w: 166, h: 46 }, // CASINO
    ];
  }
  // go_to_jail
  return [
    { x: x + 111 - 34, y: y + C.goToJail.iconCy - 34, w: 68, h: 68 }, // icon
    { x: x + 30, y: y + C.goToJail.line1Cy - 21, w: 162, h: 40 }, // GO TO
    { x: x + 36, y: y + C.goToJail.line2Cy - 21, w: 150, h: 40 }, // JAIL
  ];
}
