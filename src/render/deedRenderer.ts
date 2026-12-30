import { createCanvas } from "@napi-rs/canvas";
import {
  countUnmortgagedInGroup,
  FINANCE_RENT_BY_COUNT,
  getCompany,
  getPlayer,
  getUnmortgageCost,
  groupHasMortgage,
  INDUSTRY_MULTIPLIER_BOTH,
  INDUSTRY_MULTIPLIER_ONE,
  ownsFullGroup,
  PROPERTY_GROUPS,
  type GameState,
} from "../engine/index.js";
import { drawCompanySymbol } from "./companySymbols.js";
import {
  drawBranchIcon,
  drawCorporationIcon,
  drawParchmentGrain,
  roundedRectPath,
} from "./drawHelpers.js";
import { ensureFontsRegistered } from "./fonts.js";
import { getBoardTheme, type BoardTheme, type BoardThemeId } from "./themes.js";

export const DEED_WIDTH = 560;
export const DEED_HEIGHT = 700;

/**
 * Renders a crisp company deed card PNG (560x700) in either Modern or Vintage theme.
 * When `state` is provided, highlights live ownership, star level, active rent tier, and mortgage status.
 */
export function renderDeedCardPng(
  themeOrId: BoardTheme | BoardThemeId,
  position: number,
  state?: GameState,
): Buffer {
  ensureFontsRegistered();
  const theme = typeof themeOrId === "string" ? getBoardTheme(themeOrId) : themeOrId;
  const company = getCompany(position);
  const group = PROPERTY_GROUPS[company.group];
  const groupColor = theme.groups[company.group];
  const prop = state?.properties[position];
  const owner = prop?.ownerId && state ? getPlayer(state, prop.ownerId) : undefined;

  const canvas = createCanvas(DEED_WIDTH, DEED_HEIGHT);
  const ctx = canvas.getContext("2d");

  // Outer card background
  ctx.fillStyle = theme.palette.outerBg;
  ctx.fillRect(0, 0, DEED_WIDTH, DEED_HEIGHT);

  const cardX = 20;
  const cardY = 20;
  const cardW = DEED_WIDTH - 40;
  const cardH = DEED_HEIGHT - 40;
  const rad = theme.id === "modern" ? 20 : 4;

  ctx.save();
  ctx.shadowColor = theme.palette.shadowColor;
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  roundedRectPath(ctx, cardX, cardY, cardW, cardH, rad);
  ctx.fillStyle = theme.palette.tileBg;
  ctx.fill();
  ctx.shadowColor = "transparent";

  if (theme.useGrain) {
    ctx.save();
    roundedRectPath(ctx, cardX, cardY, cardW, cardH, rad);
    ctx.clip();
    drawParchmentGrain(ctx, cardX, cardY, cardW, cardH, 700 + position, 1200);
    ctx.restore();
  }

  ctx.lineWidth = theme.doubleRules ? 4 : 2.5;
  ctx.strokeStyle = theme.palette.tileBorder;
  roundedRectPath(ctx, cardX, cardY, cardW, cardH, rad);
  ctx.stroke();

  if (theme.doubleRules) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = theme.palette.innerFrameBorder;
    ctx.strokeRect(cardX + 8, cardY + 8, cardW - 16, cardH - 16);
  }

  // Header color band
  const headerH = 148;
  const hx = cardX + 14;
  const hy = cardY + 14;
  const hw = cardW - 28;
  roundedRectPath(ctx, hx, hy, hw, headerH, theme.id === "modern" ? 14 : 2);
  ctx.fillStyle = groupColor;
  ctx.fill();
  if (theme.id === "modern") {
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    roundedRectPath(ctx, hx, hy, hw, 42, 14);
    ctx.fill();
  }
  ctx.lineWidth = theme.doubleRules ? 2.5 : 1.5;
  ctx.strokeStyle = theme.palette.tileBorder;
  roundedRectPath(ctx, hx, hy, hw, headerH, theme.id === "modern" ? 14 : 2);
  ctx.stroke();

  // Company emblem circle
  ctx.beginPath();
  ctx.arc(hx + 44, hy + 44, 26, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0,0,0,0.24)";
  ctx.fill();
  drawCompanySymbol(ctx, company.id, company.group, hx + 44, hy + 44, 32, "#FFFFFF");

  // Position & price pill inside header (dynamically sized to text width)
  const badgeText = `#${company.position} · $${company.price.toLocaleString()}`;
  ctx.font = `bold 16px ${theme.fonts.mono}`;
  const badgeW = Math.ceil(ctx.measureText(badgeText).width) + 28;
  const badgeX = hx + hw - 20 - badgeW;
  roundedRectPath(ctx, badgeX, hy + 20, badgeW, 34, theme.id === "modern" ? 17 : 3);
  ctx.fillStyle = "rgba(0,0,0,0.32)";
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(badgeText, badgeX + badgeW / 2, hy + 38);

  // Company title & group subtitle
  ctx.textAlign = "center";
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `900 ${company.name.length > 13 ? 30 : 38}px ${theme.fonts.display}`;
  ctx.fillText(company.name, DEED_WIDTH / 2, hy + 94);

  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = `bold 14px ${theme.fonts.display}`;
  ctx.fillText(group.name.toUpperCase(), DEED_WIDTH / 2, hy + 127);

  // Profile metadata line
  let cursorY = hy + headerH + 26;
  ctx.fillStyle = theme.palette.textMuted;
  ctx.font = `bold 13px ${theme.fonts.sans}`;
  ctx.fillText(
    `Founded ${company.profile.founded}  ·  ${company.profile.headquarters}`,
    DEED_WIDTH / 2,
    cursorY,
  );
  cursorY += 28;

  // Live Owner + Star Level bar (when state supplied)
  if (prop) {
    roundedRectPath(ctx, hx, cursorY, hw, 54, theme.id === "modern" ? 10 : 3);
    ctx.fillStyle = theme.palette.hudBg;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = theme.palette.hudBorder;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 14px ${theme.fonts.sans}`;
    ctx.fillText(owner ? `Owner: ${owner.name}` : "Unowned", hx + 18, cursorY + 27);

    // Building icons / stars on right side
    if (company.buildCost !== null) {
      if (prop.buildingLevel === 5) {
        drawCorporationIcon(ctx, hx + hw - 102, cursorY + 27, 26, theme);
        ctx.textAlign = "right";
        ctx.fillStyle = theme.palette.corpRoof;
        ctx.font = `bold 14px ${theme.fonts.mono}`;
        ctx.fillText("CORP LV 5", hx + hw - 16, cursorY + 27);
      } else if (prop.buildingLevel > 0) {
        for (let i = 0; i < prop.buildingLevel; i++) {
          drawBranchIcon(ctx, hx + hw - 32 - i * 28, cursorY + 27, 22, theme);
        }
      } else {
        ctx.textAlign = "right";
        ctx.fillStyle = theme.palette.textMuted;
        ctx.font = `bold 13px ${theme.fonts.mono}`;
        ctx.fillText("BARE LOT (0/5)", hx + hw - 18, cursorY + 27);
      }
    } else {
      ctx.textAlign = "right";
      ctx.fillStyle = theme.palette.textMuted;
      ctx.font = `bold 13px ${theme.fonts.mono}`;
      ctx.fillText("NO BUILDINGS", hx + hw - 18, cursorY + 27);
    }
    cursorY += 72;
  } else {
    cursorY += 12;
  }

  // Rent Table
  const tableTitleY = cursorY;
  ctx.textAlign = "left";
  ctx.fillStyle = theme.palette.textSecondary;
  ctx.font = `bold 13px ${theme.fonts.display}`;
  ctx.fillText("RENT SCHEDULE", hx + 6, tableTitleY);
  cursorY += 14;

  const rows: Array<{ label: string; value: string; active: boolean }> = [];
  if (company.rentTable) {
    const t = company.rentTable;
    const hasMonopoly =
      prop?.ownerId && state ? ownsFullGroup(state.properties, prop.ownerId, company.group) : false;
    const anyMort = state ? groupHasMortgage(state.properties, company.group) : false;
    const lvl = prop?.buildingLevel ?? -1;

    rows.push({
      label: "Base Rent",
      value: `$${t[0].toLocaleString()}`,
      active: Boolean(prop && !prop.mortgaged && lvl === 0 && !(hasMonopoly && !anyMort)),
    });
    rows.push({
      label: "Full Group (2× Base)",
      value: `$${(t[0] * 2).toLocaleString()}`,
      active: Boolean(prop && !prop.mortgaged && lvl === 0 && hasMonopoly && !anyMort),
    });
    rows.push({ label: "1 Branch  (★☆☆☆☆)", value: `$${t[1].toLocaleString()}`, active: lvl === 1 && !prop?.mortgaged });
    rows.push({ label: "2 Branches (★★☆☆☆)", value: `$${t[2].toLocaleString()}`, active: lvl === 2 && !prop?.mortgaged });
    rows.push({ label: "3 Branches (★★★☆☆)", value: `$${t[3].toLocaleString()}`, active: lvl === 3 && !prop?.mortgaged });
    rows.push({ label: "4 Branches (★★★★☆)", value: `$${t[4].toLocaleString()}`, active: lvl === 4 && !prop?.mortgaged });
    rows.push({ label: "Corporation (★★★★★)", value: `$${t[5].toLocaleString()}`, active: lvl === 5 && !prop?.mortgaged });
  } else if (company.group === "finance") {
    const count =
      prop?.ownerId && state ? countUnmortgagedInGroup(state.properties, prop.ownerId, "finance") : -1;
    for (let i = 1; i <= 4; i++) {
      rows.push({
        label: `${i} Unmortgaged Finance`,
        value: `$${FINANCE_RENT_BY_COUNT[i as 1 | 2 | 3 | 4].toLocaleString()}`,
        active: Boolean(prop && !prop.mortgaged && count === i),
      });
    }
  } else {
    const count =
      prop?.ownerId && state ? countUnmortgagedInGroup(state.properties, prop.ownerId, "industry") : -1;
    rows.push({
      label: "1 Unmortgaged Industry",
      value: `${INDUSTRY_MULTIPLIER_ONE}× dice roll`,
      active: Boolean(prop && !prop.mortgaged && count === 1),
    });
    rows.push({
      label: "2 Unmortgaged Industry",
      value: `${INDUSTRY_MULTIPLIER_BOTH}× dice roll`,
      active: Boolean(prop && !prop.mortgaged && count >= 2),
    });
    rows.push({ label: "Example roll 7 (1 owned)", value: `$${7 * INDUSTRY_MULTIPLIER_ONE}`, active: false });
    rows.push({ label: "Example roll 7 (both)", value: `$${7 * INDUSTRY_MULTIPLIER_BOTH}`, active: false });
  }

  const rowH = company.rentTable ? 34 : 42;
  rows.forEach((row, idx) => {
    const ry = cursorY + idx * rowH;
    roundedRectPath(ctx, hx, ry, hw, rowH - 4, theme.id === "modern" ? 7 : 2);
    if (row.active) {
      ctx.fillStyle = theme.id === "modern" ? "rgba(16, 185, 129, 0.24)" : "rgba(47, 125, 50, 0.18)";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = theme.palette.centerAccent;
      ctx.stroke();
    } else if (idx % 2 === 0) {
      ctx.fillStyle = theme.palette.priceBg;
      ctx.fill();
    }

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = row.active ? theme.palette.textPrimary : theme.palette.textSecondary;
    ctx.font = `bold 15px ${theme.fonts.sans}`;
    ctx.fillText(row.label, hx + 16, ry + (rowH - 4) / 2);

    ctx.textAlign = "right";
    ctx.fillStyle = row.active ? theme.palette.centerAccent : theme.palette.textPrimary;
    ctx.font = `900 16px ${theme.fonts.mono}`;
    ctx.fillText(row.value, hx + hw - 16, ry + (rowH - 4) / 2);
  });

  // Bottom stat cards (Build / Mortgage / Unmortgage)
  const statsY = cardY + cardH - 116;
  const statGap = 12;
  const statW = (hw - statGap * 2) / 3;
  const statH = 66;
  const stats = [
    { label: "BUILD COST", value: company.buildCost !== null ? `$${company.buildCost.toLocaleString()}` : "—" },
    { label: "MORTGAGE (50%)", value: `$${company.mortgageValue.toLocaleString()}` },
    { label: "UNMORTGAGE (60%)", value: `$${getUnmortgageCost(company).toLocaleString()}` },
  ];

  stats.forEach((st, i) => {
    const sx = hx + i * (statW + statGap);
    roundedRectPath(ctx, sx, statsY, statW, statH, theme.id === "modern" ? 10 : 3);
    ctx.fillStyle = theme.palette.hudBg;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = theme.palette.hudBorder;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = theme.palette.textMuted;
    ctx.font = `bold 11px ${theme.fonts.display}`;
    ctx.fillText(st.label, sx + statW / 2, statsY + 22);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 18px ${theme.fonts.mono}`;
    ctx.fillText(st.value, sx + statW / 2, statsY + 46);
  });

  // Mortgaged stamp if currently mortgaged
  if (prop?.mortgaged) {
    ctx.save();
    ctx.translate(DEED_WIDTH / 2, DEED_HEIGHT / 2 + 20);
    ctx.rotate(-0.18);
    roundedRectPath(ctx, -165, -30, 330, 60, 8);
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = theme.palette.mortgageText;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = theme.palette.mortgageText;
    ctx.font = `900 22px ${theme.fonts.mono}`;
    ctx.fillText(
      prop.mortgageRoundsLeft !== null
        ? `MORTGAGED · ${prop.mortgageRoundsLeft}r LEFT`
        : "MORTGAGED",
      0,
      1,
    );
    ctx.restore();
  }

  // Footer
  ctx.textAlign = "center";
  ctx.fillStyle = theme.palette.textMuted;
  ctx.font = `bold 12px ${theme.fonts.display}`;
  ctx.fillText(`MONOPOLYMON · ${theme.displayName.toUpperCase()} EDITION`, DEED_WIDTH / 2, cardY + cardH - 28);

  ctx.restore();
  return canvas.toBuffer("image/png");
}
