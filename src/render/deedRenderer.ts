import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import {
  getCompany,
  getPlayer,
  getUnmortgageCost,
  PROPERTY_GROUPS,
  type GameState,
} from "../engine/index.js";
import { drawCompanySymbol } from "./companySymbols.js";
import {
  drawEditionFooter,
  drawFittedText,
  drawPaperDivider,
  drawPaperShell,
  drawTagPill,
  drawTintedCell,
  measureTextWidth,
} from "./cardKit.js";
import {
  drawOwnerSeal,
  drawUnownedSeal,
  roundedRectPath,
} from "./drawHelpers.js";
import { ensureFontsRegistered } from "./fonts.js";
import { CARD_TYPE, pickInk, withAlpha } from "./tokens.js";
import {
  buildSlipModel,
  deedMeta,
  deedRentRows,
  formatMoney,
  groupTitle,
  levelSummary,
  mortgageBanner,
  ownerRowText,
  RENT_SCHEDULE_LABEL,
  STAT_LABELS,
  tierKey,
} from "./labels.js";
import { encodePng } from "./png.js";
import { getActiveRentTier } from "./rentHighlight.js";
import { getBoardTheme, type BoardTheme, type BoardThemeId } from "./themes.js";

export const DEED_WIDTH = 560;
export const DEED_HEIGHT = 700;
export const SPOTLIGHT_CARD_WIDTH = 900;
export const SPOTLIGHT_CARD_HEIGHT = 900;

/**
 * Renders a crisp paper company deed card PNG (560x700) in either Modern or Vintage theme.
 * When `state` is provided, highlights live ownership, level, active rent tier, and mortgage status.
 */
export function renderDeedCardPng(
  themeOrId: BoardTheme | BoardThemeId,
  position: number,
  state?: GameState,
): Buffer {
  ensureFontsRegistered();
  const theme = typeof themeOrId === "string" ? getBoardTheme(themeOrId) : themeOrId;
  const canvas = createCanvas(DEED_WIDTH, DEED_HEIGHT);
  const ctx = canvas.getContext("2d");
  drawDeedCardInto(ctx, theme, position, state);
  return encodePng(canvas);
}

/**
 * Draws the 560x700 paper deed card into the supplied context (already sized 560x700).
 * Shared by `renderDeedCardPng` and `renderSpaceCardPng` for company spaces.
 */
export function drawDeedCardInto(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  position: number,
  state?: GameState,
): void {
  const company = getCompany(position);
  const prop = state?.properties[position];
  const owner = prop?.ownerId && state ? getPlayer(state, prop.ownerId) : undefined;
  const activeTier = getActiveRentTier(state, position);
  const activeKey = activeTier ? tierKey(activeTier) : null;
  const p = theme.palette;
  const W = DEED_WIDTH;

  drawPaperShell(ctx, theme, DEED_WIDTH, DEED_HEIGHT, {
    seed: 700 + position,
    grainDensity: 1200,
  });

  const hx = 24;
  const hw = W - hx * 2; // 512
  const hy = 22;
  const hh = 136;
  const groupColor = theme.groups[company.group];
  const bandInk = pickInk(groupColor);

  // Header group band (auto-ink).
  ctx.save();
  const headerRad = theme.id === "modern" ? 12 : 2;
  ctx.beginPath();
  ctx.moveTo(hx + headerRad, hy);
  ctx.lineTo(hx + hw - headerRad, hy);
  ctx.quadraticCurveTo(hx + hw, hy, hx + hw, hy + headerRad);
  ctx.lineTo(hx + hw, hy + hh - headerRad);
  ctx.quadraticCurveTo(hx + hw, hy + hh, hx + hw - headerRad, hy + hh);
  ctx.lineTo(hx + headerRad, hy + hh);
  ctx.quadraticCurveTo(hx, hy + hh, hx, hy + hh - headerRad);
  ctx.lineTo(hx, hy + headerRad);
  ctx.quadraticCurveTo(hx, hy, hx + headerRad, hy);
  ctx.closePath();
  ctx.fillStyle = groupColor;
  ctx.fill();
  ctx.lineWidth = theme.doubleRules ? 2.5 : 1.5;
  ctx.strokeStyle = theme.doubleRules ? p.paperInk : withAlpha(p.paperInk, 0.35);
  ctx.stroke();
  ctx.restore();

  // Emblem + space index + price (auto-ink on the band).
  drawCompanySymbol(ctx, company.id, company.group, hx + 42, hy + 44, 46, bandInk);
  ctx.save();
  ctx.fillStyle = bandInk;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = `700 20px ${theme.fonts.sansBold}`;
  ctx.fillText(`SPACE #${company.position}`, hx + 78, hy + 44 + 1);
  ctx.textAlign = "right";
  ctx.font = `700 28px ${theme.fonts.monoBold}`;
  ctx.fillText(formatMoney(company.price), hx + hw - 22, hy + 44 + 1);
  ctx.restore();

  // Title case company name.
  drawFittedText(ctx, company.name, W / 2, hy + 88, {
    fontAlias: theme.fonts.displayBlack,
    weight: 900,
    maxSize: CARD_TYPE.deedTitle,
    minSize: 26,
    maxWidth: hw - 44,
    color: bandInk,
  });

  // Group name.
  drawFittedText(ctx, groupTitle(company.group).toUpperCase(), W / 2, hy + 118, {
    fontAlias: theme.fonts.sansBold,
    weight: 700,
    maxSize: 14,
    minSize: 11,
    maxWidth: hw - 44,
    color: bandInk,
  });

  // Mortgage banner: full-width under the header so rows are never covered.
  let cursorY = hy + hh;
  if (prop?.mortgaged) {
    const bannerY = cursorY + 8;
    const bannerH = 42;
    const signal = p.signal;
    const bannerInk = pickInk(signal);
    ctx.save();
    roundedRectPath(ctx, hx, bannerY, hw, bannerH, theme.id === "modern" ? 8 : 3);
    ctx.fillStyle = signal;
    ctx.fill();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = bannerInk;
    ctx.font = `700 22px ${theme.fonts.sansBold}`;
    ctx.fillText(mortgageBanner(prop.mortgageRoundsLeft ?? null), W / 2, bannerY + bannerH / 2 + 1);
    ctx.restore();
    cursorY = bannerY + bannerH;
  }

  // Owner row (seal + name + level).
  const ownerY = cursorY + 12;
  const ownerH = 48;
  drawTintedCell(ctx, theme, hx, ownerY, hw, ownerH, p.paperTint, theme.id === "modern" ? 10 : 3);

  const seat = owner && state ? state.players.findIndex((pl) => pl.id === owner.id) + 1 : 0;
  const sealToken = theme.tokens[(Math.max(1, seat) - 1) % theme.tokens.length]!;
  if (owner) {
    drawOwnerSeal(
      ctx,
      hx + 28,
      ownerY + ownerH / 2,
      15,
      { shape: sealToken.shape, fill: sealToken.fill, ink: sealToken.accent },
      String(sealToken.index + 1),
    );
  } else {
    drawUnownedSeal(ctx, hx + 28, ownerY + ownerH / 2, 13, p.paperMuted, p.paper);
  }

  ctx.save();
  ctx.fillStyle = p.paperInk;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = `700 21px ${theme.fonts.sansBold}`;
  ctx.fillText(ownerRowText(owner?.name), hx + 52, ownerY + ownerH / 2 + 1);

  ctx.fillStyle = p.paperMuted;
  ctx.textAlign = "right";
  ctx.font = `500 17px ${theme.fonts.sansMedium}`;
  ctx.fillText(levelSummary(company, prop?.buildingLevel ?? 0), hx + hw - 16, ownerY + ownerH / 2 + 1);
  ctx.restore();
  cursorY = ownerY + ownerH;

  // Rent schedule title + rows.
  const titleY = cursorY + 24;
  ctx.save();
  ctx.fillStyle = p.paperMuted;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `700 13px ${theme.fonts.sansBold}`;
  ctx.fillText(RENT_SCHEDULE_LABEL.toUpperCase(), hx + 6, titleY);
  ctx.restore();

  const rows = deedRentRows(company);
  const rowsTop = titleY + 14;
  const statY = 574;
  const rowsBottom = statY - 14;
  const gap = 4;
  const maxRowH = company.rentTable ? 38 : 52;
  const rowH = Math.min(
    maxRowH,
    Math.floor((rowsBottom - rowsTop - gap * (rows.length - 1)) / rows.length),
  );

  rows.forEach((row, idx) => {
    const ry = rowsTop + idx * (rowH + gap);
    const active = !row.example && activeKey !== null && tierKey(row.tier) === activeKey;

    ctx.save();
    if (active) {
      roundedRectPath(ctx, hx, ry, hw, rowH, theme.id === "modern" ? 6 : 2);
      ctx.fillStyle = p.paperHighlight;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = p.paperInk;
      ctx.stroke();
    } else if (idx % 2 === 0) {
      roundedRectPath(ctx, hx, ry, hw, rowH, theme.id === "modern" ? 6 : 2);
      ctx.fillStyle = p.paperTint;
      ctx.fill();
    }

    const cy = ry + rowH / 2 + 1;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = p.paperInk;
    ctx.font = `600 18px ${theme.fonts.sansSemiBold}`;
    ctx.fillText(row.label, hx + 16, cy);
    const labelW = ctx.measureText(row.label).width;

    if (active) {
      drawTagPill(ctx, "CURRENT", hx + 16 + labelW + 10, cy - 1, theme, { filled: true, fontSize: 12 });
    }

    ctx.textAlign = "right";
    ctx.fillStyle = p.paperInk;
    ctx.font = `700 20px ${theme.fonts.monoBold}`;
    ctx.fillText(row.value, hx + hw - 16, cy);
    ctx.restore();
  });

  // Non-buildable groups get a one-line plain-language note under the ladder.
  if (!company.rentTable) {
    const note =
      company.group === "finance"
        ? "Rent is set by the owner's unmortgaged Finance companies."
        : "Rent = dice roll × multiplier. Examples show a roll of 7.";
    const noteY = rowsTop + rows.length * (rowH + gap) + 16;
    drawFittedText(ctx, note, W / 2, noteY, {
      fontAlias: theme.fonts.sansMedium,
      weight: 500,
      maxSize: 15,
      minSize: 11,
      maxWidth: hw - 20,
      color: p.paperMuted,
    });
  }

  // Stat strip (Build / Mortgage / Unmortgage).
  const statGap = 10;
  const statW = (hw - statGap * 2) / 3;
  const statH = 58;
  const stats: Array<{ label: string; value: string }> = [
    {
      label: STAT_LABELS.build,
      value: company.buildCost !== null ? formatMoney(company.buildCost) : "None",
    },
    { label: STAT_LABELS.mortgage, value: formatMoney(company.mortgageValue) },
    { label: STAT_LABELS.unmortgage, value: formatMoney(getUnmortgageCost(company)) },
  ];
  stats.forEach((st, i) => {
    const sx = hx + i * (statW + statGap);
    drawTintedCell(ctx, theme, sx, statY, statW, statH, p.paperTint, theme.id === "modern" ? 8 : 3);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = p.paperMuted;
    ctx.font = `700 12px ${theme.fonts.sansBold}`;
    ctx.fillText(st.label.toUpperCase(), sx + statW / 2, statY + 19);
    ctx.fillStyle = p.paperInk;
    ctx.font = `700 22px ${theme.fonts.monoBold}`;
    ctx.fillText(st.value, sx + statW / 2, statY + 40);
    ctx.restore();
  });

  // Metadata line.
  drawFittedText(ctx, deedMeta(company), W / 2, 650, {
    fontAlias: theme.fonts.sansMedium,
    weight: 500,
    maxSize: CARD_TYPE.deedMeta,
    minSize: 11,
    maxWidth: hw - 8,
    color: p.paperMuted,
  });

  // Footer.
  drawEditionFooter(ctx, theme, W / 2, 674);
}

/**
 * Renders the standalone 900x900 landing-slip company card (paper) for tests/previews.
 */
export function renderSpotlightCompanyCardPng(
  themeOrId: BoardTheme | BoardThemeId,
  position: number,
  state?: GameState,
): Buffer {
  ensureFontsRegistered();
  const theme = typeof themeOrId === "string" ? getBoardTheme(themeOrId) : themeOrId;
  const canvas = createCanvas(SPOTLIGHT_CARD_WIDTH, SPOTLIGHT_CARD_HEIGHT);
  const ctx = canvas.getContext("2d");
  drawSpotlightCompanyCardInto(ctx, theme, position, state);
  return encodePng(canvas);
}

/**
 * Draws the 900x900 landing slip ("certificate + table" reading surface) into the supplied
 * context (already sized 900x900). Raster-only so the board spotlight composites it without
 * a PNG round-trip.
 *
 * Layout: header band (emblem, #index, price) → title case company name → identity row
 * (group · owner + seal) → hero block (state-driven label + value + subline) → current/next
 * tier rows → footer costs. The full rent table lives on the deed only.
 */
export function drawSpotlightCompanyCardInto(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  position: number,
  state?: GameState,
): void {
  const model = buildSlipModel(position, state);
  const company = model.company;
  const p = theme.palette;
  const W = SPOTLIGHT_CARD_WIDTH;
  const H = SPOTLIGHT_CARD_HEIGHT;
  const groupColor = theme.groups[company.group];
  const bandInk = pickInk(groupColor);

  drawPaperShell(ctx, theme, W, H, {
    seed: 900 + position,
    grainDensity: 1600,
    radius: theme.id === "modern" ? 22 : 8,
  });

  // Header band.
  const hx = 26;
  const hy = 26;
  const hw = W - hx * 2; // 848
  const hh = 150;
  const headerRad = theme.id === "modern" ? 20 : 6;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(hx, hy, hw, hh, headerRad);
  ctx.fillStyle = groupColor;
  ctx.fill();
  ctx.lineWidth = theme.doubleRules ? 3 : 1.5;
  ctx.strokeStyle = theme.doubleRules ? p.paperInk : withAlpha(p.paperInk, 0.3);
  ctx.stroke();
  ctx.restore();

  drawCompanySymbol(ctx, company.id, company.group, hx + 64, hy + hh / 2, 56, bandInk);

  ctx.save();
  ctx.textBaseline = "middle";
  ctx.fillStyle = bandInk;
  ctx.textAlign = "left";
  ctx.font = `700 ${CARD_TYPE.slipMeta}px ${theme.fonts.sansBold}`;
  ctx.fillText(`#${company.position}`, hx + 112, hy + hh / 2 + 1);
  ctx.textAlign = "right";
  ctx.font = `700 ${CARD_TYPE.slipPrice}px ${theme.fonts.monoBold}`;
  ctx.fillText(model.price, hx + hw - 28, hy + hh / 2 + 1);
  ctx.restore();

  // Title case company name (64px / 52 for long names).
  const titleSize = company.name.length > 12 ? CARD_TYPE.slipTitleLong : CARD_TYPE.slipTitle;
  drawFittedText(ctx, company.name, W / 2, 244, {
    fontAlias: theme.fonts.displayBlack,
    weight: 900,
    maxSize: titleSize,
    minSize: 38,
    maxWidth: 800,
    color: p.paperInk,
  });

  // Identity row: owner seal + "Group · Unowned/Owned by X".
  const identityY = 320;
  const identitySize = (() => {
    const base = CARD_TYPE.slipIdentity;
    let size = base;
    while (size > 24 && measureTextWidth(ctx, model.identity, theme.fonts.sansSemiBold, size, 600) > 760) {
      size -= 1;
    }
    return size;
  })();
  const identityW = measureTextWidth(ctx, model.identity, theme.fonts.sansSemiBold, identitySize, 600);
  const sealR = 20;
  const sealGap = 14;
  const identityStart = W / 2 - (sealR * 2 + sealGap + identityW) / 2;
  if (model.ownerSeal) {
    drawOwnerSeal(ctx, identityStart + sealR, identityY, sealR, model.ownerSeal, String(model.ownerSeal.seat));
  } else {
    drawUnownedSeal(ctx, identityStart + sealR, identityY, sealR - 2, p.paperMuted, p.paper);
  }
  ctx.save();
  ctx.fillStyle = p.paperInk;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `600 ${identitySize}px ${theme.fonts.sansSemiBold}`;
  ctx.fillText(model.identity, identityStart + sealR * 2 + sealGap, identityY + 1);
  ctx.restore();

  drawPaperDivider(ctx, theme, 48, W - 48, 362, 2);

  // Hero block: labelled state value.
  drawFittedText(ctx, model.hero.label, W / 2, 414, {
    fontAlias: theme.fonts.sansBold,
    weight: 700,
    maxSize: CARD_TYPE.slipHeroLabel,
    minSize: 28,
    maxWidth: 800,
    color: p.paperMuted,
  });
  drawFittedText(ctx, model.hero.value, W / 2, 512, {
    fontAlias: theme.fonts.monoBold,
    weight: 700,
    maxSize: CARD_TYPE.slipHeroValue,
    minSize: 64,
    maxWidth: 800,
    color: p.paperInk,
  });
  drawFittedText(ctx, model.hero.subline, W / 2, 590, {
    fontAlias: theme.fonts.sansSemiBold,
    weight: 600,
    maxSize: 30,
    minSize: 20,
    maxWidth: 800,
    color: p.paperMuted,
  });

  drawPaperDivider(ctx, theme, 48, W - 48, 624, 2);

  // Current tier row + next tier row (canonical labels).
  const rowX = 40;
  const rowW = W - 80; // 820
  const rowH = 58;
  // Only a genuinely collectable tier is highlighted as CURRENT; no-rent states show the
  // first ladder row as neutral context (outlined tag, tinted row).
  const currentIsActive = model.current.tag === "CURRENT";
  const rows: Array<{ tag: string; label: string; value: string; active: boolean; y: number }> = [
    {
      tag: model.current.tag,
      label: model.current.label,
      value: model.current.value,
      active: currentIsActive,
      y: 646,
    },
  ];
  if (model.next) {
    rows.push({
      tag: model.next.tag,
      label: model.next.label,
      value: model.next.value,
      active: false,
      y: 712,
    });
  }

  rows.forEach((row) => {
    const cy = row.y + rowH / 2;
    if (row.active) {
      roundedRectPath(ctx, rowX, row.y, rowW, rowH, theme.id === "modern" ? 14 : 4);
      ctx.fillStyle = p.paperHighlight;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = p.paperInk;
      ctx.stroke();
    } else {
      roundedRectPath(ctx, rowX, row.y, rowW, rowH, theme.id === "modern" ? 14 : 4);
      ctx.fillStyle = p.paperTint;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = p.paperRule;
      ctx.stroke();
    }

    const tagW = drawTagPill(ctx, row.tag, rowX + 16, cy, theme, {
      filled: row.active,
      fontSize: 15,
    });
    const labelX = rowX + 16 + tagW + 14;

    ctx.save();
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    ctx.fillStyle = p.paperInk;
    ctx.font = `700 ${CARD_TYPE.slipRowValue}px ${theme.fonts.monoBold}`;
    ctx.fillText(row.value, rowX + rowW - 20, cy + 1);
    const valueW = ctx.measureText(row.value).width;

    ctx.textAlign = "left";
    ctx.font = `600 ${CARD_TYPE.slipRowLabel}px ${theme.fonts.sansSemiBold}`;
    ctx.fillStyle = p.paperInk;
    const maxLabelW = rowX + rowW - 20 - valueW - 16 - labelX;
    let size = CARD_TYPE.slipRowLabel;
    ctx.font = `600 ${size}px ${theme.fonts.sansSemiBold}`;
    while (size > 20 && ctx.measureText(row.label).width > maxLabelW) {
      size -= 1;
      ctx.font = `600 ${size}px ${theme.fonts.sansSemiBold}`;
    }
    ctx.fillText(row.label, labelX, cy + 1);
    ctx.restore();
  });

  // Footer: build / mortgage / unmortgage costs.
  drawFittedText(ctx, model.footer, W / 2, 844, {
    fontAlias: theme.fonts.sansMedium,
    weight: 500,
    maxSize: CARD_TYPE.slipFooter,
    minSize: 22,
    maxWidth: 820,
    color: p.paperMuted,
  });
}
