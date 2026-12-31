/**
 * Shared copy + rent vocabulary for every rendered surface (board, deed, landing slip,
 * space cards, system sheet). One fact, one label: the board, spotlight, deed and cards all
 * read from these helpers so casing, money format and tier names never drift.
 */
import {
  CHANCE_CARDS,
  FINANCE_RENT_BY_COUNT,
  INDUSTRY_MULTIPLIER_BOTH,
  INDUSTRY_MULTIPLIER_ONE,
  PROPERTY_GROUPS,
  calculateRent,
  countUnmortgagedInGroup,
  getActiveElapsedMinutes,
  getAuctionOpeningBid,
  getCompany,
  getCurrentPlayer,
  getPlayer,
  getRentTaxRate,
  getUnmortgageCost,
  groupHasMortgage,
  isSalaryActive,
  ownsFullGroup,
  type ChanceCardId,
  type CompanySpace,
  type GameState,
  type PropertyGroupId,
  type PropertyState,
} from "../engine/index.js";
import type { ActiveRentTier } from "./rentHighlight.js";
import { ownerSealForSeat, type SeatShape } from "./tokens.js";
import type { ThemeFonts } from "./themes.js";

/** Formats an integer with thousands separators (locale independent). */
export function formatNumber(value: number): string {
  const rounded = Math.round(value);
  const negative = rounded < 0;
  const digits = Math.abs(rounded).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return negative ? `-${grouped}` : grouped;
}

/** Canonical money format used everywhere: full `$N,NNN`. */
export function formatMoney(value: number): string {
  const rounded = Math.round(value);
  return rounded < 0 ? `-$${formatNumber(-rounded)}` : `$${formatNumber(rounded)}`;
}

/** Group display name (title case, e.g. "Social Networks"). */
export function groupName(group: PropertyGroupId): string {
  return PROPERTY_GROUPS[group].name;
}

/** Exact group name used by the deed/space/board headers. */
export function groupTitle(group: PropertyGroupId): string {
  return groupName(group);
}

/**
 * Board tile aliases. Only used where the full name would not fit the 124.9px-wide
 * top/bottom tiles on one line at 28px Barlow Condensed Bold (fit-tested in
 * tests/design_tokens.test.ts). Side tiles and all cards use the full name.
 */
export const BOARD_NAME_ALIASES: Readonly<Record<string, string>> = {
  "qatar-airways": "Qatar Air",
  "turkish-airlines": "Turkish Air",
};

/** Name shown on a board tile for `company`. */
export function boardCompanyName(company: CompanySpace): string {
  return BOARD_NAME_ALIASES[company.id] ?? company.name;
}

// ---------------------------------------------------------------------------
// Rent tiers
// ---------------------------------------------------------------------------

export function tierKey(tier: ActiveRentTier): string {
  switch (tier.kind) {
    case "base":
      return "base";
    case "full-group":
      return "full-group";
    case "building":
      return `building-${tier.level}`;
    case "finance":
      return `finance-${tier.count}`;
    case "industry":
      return `industry-${tier.count}`;
  }
}

/** Canonical tier label shared by deed, landing slip and tests. */
export function tierLabel(tier: ActiveRentTier): string {
  switch (tier.kind) {
    case "base":
      return "Base rent";
    case "full-group":
      return "Full group · 2×";
    case "building":
      return tier.level === 5 ? "Corporation" : `${tier.level} branch${tier.level === 1 ? "" : "es"}`;
    case "finance":
      return `${tier.count} finance owned`;
    case "industry":
      return `${tier.count} industr${tier.count === 1 ? "y" : "ies"} owned`;
  }
}

/** Rent paid for a tier (gross, before any rent tax). Industry depends on the dice total. */
export function tierCashValue(company: CompanySpace, tier: ActiveRentTier, diceTotal: number): number {
  if (company.group === "finance") {
    if (tier.kind !== "finance") return 0;
    return FINANCE_RENT_BY_COUNT[tier.count as 1 | 2 | 3 | 4] ?? 0;
  }
  if (company.group === "industry") {
    const count = tier.kind === "industry" ? tier.count : 1;
    const multiplier = count >= 2 ? INDUSTRY_MULTIPLIER_BOTH : INDUSTRY_MULTIPLIER_ONE;
    return Math.max(0, Math.round(diceTotal)) * multiplier;
  }
  const table = company.rentTable;
  if (!table) return 0;
  if (tier.kind === "base") return table[0];
  if (tier.kind === "full-group") return table[0] * 2;
  if (tier.kind === "building") return table[tier.level] ?? 0;
  return 0;
}

export interface RentLadderRow {
  tier: ActiveRentTier;
  label: string;
  value: string;
}

function industryMultiplier(tier: ActiveRentTier): number {
  return tier.kind === "industry" && tier.count >= 2 ? INDUSTRY_MULTIPLIER_BOTH : INDUSTRY_MULTIPLIER_ONE;
}

/** Canonical rent ladder for a company (7 buildable, 4 finance, 2 industry tiers). */
export function rentLadder(company: CompanySpace): RentLadderRow[] {
  const rows: RentLadderRow[] = [];
  const push = (tier: ActiveRentTier): void => {
    const value =
      company.group === "industry"
        ? `${industryMultiplier(tier)}× dice roll`
        : formatMoney(tierCashValue(company, tier, 0));
    rows.push({ tier, label: tierLabel(tier), value });
  };

  if (company.rentTable) {
    push({ kind: "base" });
    push({ kind: "full-group" });
    for (const level of [1, 2, 3, 4, 5] as const) {
      push({ kind: "building", level });
    }
  } else if (company.group === "finance") {
    for (const count of [1, 2, 3, 4] as const) {
      push({ kind: "finance", count });
    }
  } else {
    for (const count of [1, 2] as const) {
      push({ kind: "industry", count });
    }
  }
  return rows;
}

export interface DeedRentRow extends RentLadderRow {
  /** True for illustrative example rows (Industry only); never marked CURRENT. */
  example?: boolean;
}

/**
 * Rows on the full deed table. Industry adds two worked examples (roll 7) so the
 * dice-multiplier rule reads as concrete money.
 */
export function deedRentRows(company: CompanySpace): DeedRentRow[] {
  const rows: DeedRentRow[] = rentLadder(company).map((row) => ({ ...row }));
  if (company.group === "industry") {
    const roll = 7;
    rows.push({
      tier: { kind: "industry", count: 1 },
      label: "Example · roll 7 (1 industry)",
      value: formatMoney(roll * INDUSTRY_MULTIPLIER_ONE),
      example: true,
    });
    rows.push({
      tier: { kind: "industry", count: 2 },
      label: "Example · roll 7 (both)",
      value: formatMoney(roll * INDUSTRY_MULTIPLIER_BOTH),
      example: true,
    });
  }
  return rows;
}

/**
 * Tier used for the landing slip's "current tier" row, even when no rent is currently
 * collectable (mortgaged / owner in Jail / unowned). Mirrors `getActiveRentTier` rules
 * without the rent-blocking checks.
 */
export function getDisplayTier(state: GameState | undefined, position: number): ActiveRentTier {
  const company = getCompany(position);
  const ladder = rentLadder(company);
  const prop = state?.properties[position];
  if (!state || !prop || !prop.ownerId) {
    return ladder[0]!.tier;
  }
  if (company.group === "finance") {
    const count = countUnmortgagedInGroup(state.properties, prop.ownerId, "finance");
    return { kind: "finance", count: Math.min(4, Math.max(1, count)) as 1 | 2 | 3 | 4 };
  }
  if (company.group === "industry") {
    const count = countUnmortgagedInGroup(state.properties, prop.ownerId, "industry");
    return { kind: "industry", count: count >= 2 ? 2 : 1 };
  }
  if (prop.buildingLevel > 0) {
    return { kind: "building", level: prop.buildingLevel };
  }
  const fullGroup =
    ownsFullGroup(state.properties, prop.ownerId, company.group) &&
    !groupHasMortgage(state.properties, company.group);
  return fullGroup ? { kind: "full-group" } : { kind: "base" };
}

/** The next tier after `tier` in the company's ladder, or null at the top. */
export function nextRentTier(company: CompanySpace, tier: ActiveRentTier): ActiveRentTier | null {
  const ladder = rentLadder(company);
  const currentKey = tierKey(tier);
  const index = ladder.findIndex((row) => tierKey(row.tier) === currentKey);
  if (index < 0) return ladder[0]?.tier ?? null;
  return ladder[index + 1]?.tier ?? null;
}

// ---------------------------------------------------------------------------
// Levels, ownership, mortgage, status
// ---------------------------------------------------------------------------

/** Plain-language level summary, e.g. "Level 3 · 3 branches" or "Level 5 · Corporation". */
export function levelSummary(company: CompanySpace, level: number): string {
  if (company.buildCost === null) return "No buildings";
  if (level <= 0) return "Level 0 · no branches";
  if (level >= 5) return "Level 5 · Corporation";
  return `Level ${level} · ${level} branch${level === 1 ? "" : "es"}`;
}

/** Short level name used on the board badge and in prose ("Corporation", "3 branches"). */
export function levelName(level: number): string {
  return level >= 5 ? "Corporation" : level <= 0 ? "No branches" : `${level} branch${level === 1 ? "" : "es"}`;
}

export function ownerLabel(ownerName?: string): string {
  return ownerName ? `Owned by ${ownerName}` : "Unowned";
}

export function identityLine(group: PropertyGroupId, ownerName?: string): string {
  return `${groupTitle(group)} · ${ownerLabel(ownerName)}`;
}

/** Deed owner row: "Owner · Alice" or "Unowned". */
export function ownerRowText(ownerName?: string): string {
  return ownerName ? `Owner · ${ownerName}` : "Unowned";
}

/** Deed metadata line: labelled space index + company profile flavour. */
export function deedMeta(company: CompanySpace): string {
  return `Space #${company.position} · Founded ${company.profile.founded} · ${company.profile.headquarters}`;
}

/** Shared stat-strip labels for the deed. */
export const STAT_LABELS = {
  build: "Build cost",
  mortgage: "Mortgage (50%)",
  unmortgage: "Unmortgage (60%)",
} as const;

export const RENT_SCHEDULE_LABEL = "Rent schedule";

/** Full-width deed banner under the header (never covers table rows). */
export function mortgageBanner(rounds: number | null): string {
  if (rounds === null) return "Mortgaged · no rent";
  return `Mortgaged · forced auction in ${rounds} round${rounds === 1 ? "" : "s"}`;
}

/** Compact board marker, e.g. "MORTGAGED · 4r" / "MORTGAGED". */
export function mortgagePill(rounds: number | null): string {
  return rounds === null ? "MORTGAGED" : `MORTGAGED · ${rounds}r`;
}

/** Center-court economy line; time-dependent like the old HUD, so stale snapshots differ. */
export function economyLine(state: GameState, nowMs?: number): string {
  const refNow = nowMs ?? Date.now();
  const elapsedMin = getActiveElapsedMinutes(state, refNow);
  const salaryOn = isSalaryActive(state, refNow);
  const taxPct = Math.round(getRentTaxRate(state.rules, elapsedMin) * 100);
  return `SALARY ${salaryOn ? "ON" : "OFF"} · RENT TAX ${taxPct}%`;
}

// ---------------------------------------------------------------------------
// Chance cards
// ---------------------------------------------------------------------------

/** Destination tile for movement Chance cards (used for spotlight highlighting). */
export const CHANCE_CARD_DESTINATIONS: Readonly<Partial<Record<ChanceCardId, number>>> = {
  advance_to_go: 0,
  go_to_jail: 10,
  advance_to_tesla: 31,
  casino_trip: 20,
  advance_to_amazon: 26,
  advance_to_mcdonalds: 11,
};

/**
 * The "extra clause" of a Chance card: the title names the action, the body carries only
 * what the title does not already say. Cards whose title is not a full sentence keep their
 * complete rules text.
 */
export function chanceCardExtra(id: ChanceCardId): string {
  switch (id) {
    case "advance_to_go":
      return "Collect $2,000 salary plus $1,000 landing bonus ($3,000 if salary is active).";
    case "go_to_jail":
      return "Do not pass GO, do not collect salary.";
    case "advance_to_tesla":
    case "casino_trip":
    case "advance_to_amazon":
    case "advance_to_mcdonalds":
      return "Collect salary if you pass GO.";
    default:
      return CHANCE_CARDS[id].description;
  }
}

export function chanceCardTitle(id: ChanceCardId): string {
  return CHANCE_CARDS[id].title;
}

// ---------------------------------------------------------------------------
// Landing-slip view model
// ---------------------------------------------------------------------------

export type SlipHeroKind =
  | "price"
  | "rent-due"
  | "rent-paid"
  | "your-company"
  | "mortgaged"
  | "no-rent";

export interface SlipHero {
  kind: SlipHeroKind;
  label: string;
  value: string;
  subline: string;
}

/**
 * Tag shown on a landing-slip tier row. "CURRENT" is reserved for states where rent is
 * actually collectable; no-rent states use a neutral context tag instead so the slip never
 * labels a tier CURRENT above "MORTGAGED / NO RENT" or "PRICE".
 */
export type SlipRowTag =
  | "CURRENT"
  | "NEXT"
  | "IF OWNED"
  | "WHEN UNMORTGAGED"
  | "WHEN OUT OF JAIL"
  | "WHEN RENTABLE";

export interface SlipTierRow {
  tag: SlipRowTag;
  label: string;
  value: string;
  tier: ActiveRentTier;
}

export interface SlipOwnerSeal {
  seat: number;
  shape: SeatShape;
  name: string;
  fill: string;
  ink: string;
}

export interface SlipModel {
  position: number;
  company: CompanySpace;
  groupId: PropertyGroupId;
  groupName: string;
  identity: string;
  price: string;
  ownerSeal: SlipOwnerSeal | null;
  ownerName: string | null;
  hero: SlipHero;
  current: SlipTierRow;
  next: SlipTierRow | null;
  footer: string;
  mortgaged: boolean;
  mortgageBanner: string | null;
  level: string;
}

function rentValueForDisplay(
  company: CompanySpace,
  tier: ActiveRentTier,
  state: GameState | undefined,
): string {
  const diceTotal = state?.lastRoll?.total ?? 0;
  if (company.group === "industry" && diceTotal <= 0) {
    return `${industryMultiplier(tier)}× roll`;
  }
  return formatMoney(tierCashValue(company, tier, diceTotal));
}

/**
 * Derives the landing slip's copy from game state:
 *  - unowned / no state      → PRICE + "Auction opens at $X"
 *  - mortgaged               → MORTGAGED / NO RENT
 *  - owner in Jail           → NO RENT (or YOUR COMPANY with $0)
 *  - current player owns it  → YOUR COMPANY + current rent
 *  - other owner, rent debt  → RENT DUE
 *  - other owner, landed     → RENT PAID
 *  - other owner, viewing    → RENT DUE ("Rent if landed")
 */
export function buildSlipModel(position: number, state?: GameState): SlipModel {
  const company = getCompany(position);
  const prop: PropertyState | undefined = state?.properties[position];
  const owner = prop?.ownerId && state ? getPlayer(state, prop.ownerId) : undefined;
  const current = state ? getCurrentPlayer(state) : undefined;
  const tier = getDisplayTier(state, position);
  const ladder = rentLadder(company);
  const currentIndex = Math.max(
    0,
    ladder.findIndex((row) => tierKey(row.tier) === tierKey(tier)),
  );
  const nextTier = ladder[currentIndex + 1]?.tier ?? null;
  const currentRow = ladder[currentIndex] ?? ladder[0]!;
  const nextRow = nextTier
    ? ladder.find((row) => tierKey(row.tier) === tierKey(nextTier)) ?? null
    : null;

  const ownerSeal: SlipOwnerSeal | null = (() => {
    if (!owner || !state) return null;
    const seatIndex = state.players.findIndex((p) => p.id === owner.id);
    const seal = ownerSealForSeat(seatIndex >= 0 ? seatIndex + 1 : 1);
    return { seat: seal.seat, shape: seal.shape, name: seal.name, fill: seal.fill, ink: seal.ink };
  })();

  let hero: SlipHero;
  if (!state || !prop || !prop.ownerId) {
    const opening = state
      ? getAuctionOpeningBid(company.price, state.rules)
      : Math.round(company.price * 0.1);
    hero = {
      kind: "price",
      label: "PRICE",
      value: formatMoney(company.price),
      subline: `Auction opens at ${formatMoney(opening)}`,
    };
  } else if (prop.mortgaged) {
    const rounds = prop.mortgageRoundsLeft;
    hero = {
      kind: "mortgaged",
      label: "MORTGAGED",
      value: "NO RENT",
      subline:
        rounds !== null
          ? `Forced auction in ${rounds} round${rounds === 1 ? "" : "s"}`
          : "Unmortgage to collect rent again",
    };
  } else if (owner?.inJail) {
    if (current && owner.id === current.id) {
      hero = {
        kind: "no-rent",
        label: "YOUR COMPANY",
        value: formatMoney(0),
        subline: "You are in Jail · no rent collected",
      };
    } else {
      hero = {
        kind: "no-rent",
        label: "NO RENT",
        value: formatMoney(0),
        subline: `${owner.name} is in Jail · no rent collected`,
      };
    }
  } else if (current && owner?.id === current.id) {
    hero = {
      kind: "your-company",
      label: "YOUR COMPANY",
      value: rentValueForDisplay(company, tier, state),
      subline: `Current rent · ${tierLabel(tier)}`,
    };
  } else if (owner) {
    const phase = state.phase;
    const owesRent =
      phase.kind === "debt" && phase.debtorId === current?.id && phase.creditorId === owner.id;
    const landed = current?.position === position;
    const gross = rentValueForDisplay(company, tier, state);
    if (owesRent) {
      hero = {
        kind: "rent-due",
        label: "RENT DUE",
        value: gross,
        subline: `Gross rent · ${tierLabel(tier)} · paid to ${owner.name}`,
      };
    } else if (landed) {
      hero = {
        kind: "rent-paid",
        label: "RENT PAID",
        value: gross,
        subline: `Gross rent · ${tierLabel(tier)} · ${owner.name}`,
      };
    } else {
      hero = {
        kind: "rent-due",
        label: "RENT DUE",
        value: gross,
        subline: `Rent if landed · ${tierLabel(tier)}`,
      };
    }
  } else {
    // Defensive fallback: owner id missing from players list.
    hero = {
      kind: "rent-due",
      label: "RENT DUE",
      value: rentValueForDisplay(company, tier, state),
      subline: tierLabel(tier),
    };
  }

  const footer =
    company.buildCost !== null
      ? `Build ${formatMoney(company.buildCost)} · Mortgage ${formatMoney(company.mortgageValue)} · Unmortgage ${formatMoney(getUnmortgageCost(company))}`
      : `No build cost · Mortgage ${formatMoney(company.mortgageValue)} · Unmortgage ${formatMoney(getUnmortgageCost(company))}`;

  const currentDisplay = rentValueForDisplay(company, currentRow.tier, state);
  const nextDisplay = nextRow ? rentValueForDisplay(company, nextRow.tier, state) : "";

  // "CURRENT" only when rent is collectable; otherwise label the first ladder row as
  // context (unowned / mortgaged / owner in Jail) so it cannot contradict the hero block.
  const currentTag: SlipRowTag =
    hero.kind === "price"
      ? "IF OWNED"
      : hero.kind === "mortgaged"
        ? owner?.inJail
          ? "WHEN RENTABLE"
          : "WHEN UNMORTGAGED"
        : hero.kind === "no-rent"
          ? "WHEN OUT OF JAIL"
          : "CURRENT";

  return {
    position,
    company,
    groupId: company.group,
    groupName: groupTitle(company.group),
    identity: identityLine(company.group, owner?.name),
    price: formatMoney(company.price),
    ownerSeal,
    ownerName: owner?.name ?? null,
    hero,
    current: {
      tag: currentTag,
      label: currentRow.label,
      value: currentDisplay,
      tier: currentRow.tier,
    },
    next: nextRow
      ? { tag: "NEXT", label: nextRow.label, value: nextDisplay, tier: nextRow.tier }
      : null,
    footer,
    mortgaged: prop?.mortgaged === true,
    mortgageBanner: prop?.mortgaged ? mortgageBanner(prop.mortgageRoundsLeft) : null,
    level: levelSummary(company, prop?.buildingLevel ?? 0),
  };
}

/** Full gross rent for the company at `position` (before rent tax). */
export function grossRent(state: GameState, position: number): number {
  const diceTotal = state.lastRoll?.total ?? 0;
  return calculateRent(position, state.properties, diceTotal);
}

// ---------------------------------------------------------------------------
// Font helpers
// ---------------------------------------------------------------------------

/** Builds a canvas font string for a role alias (aliases are single faces). */
export function font(size: number, alias: string, weight: 400 | 500 | 600 | 700 | 800 | 900 = 400): string {
  return `${weight} ${size}px ${alias}`;
}

/** Convenience role fonts bound to a theme. */
export function themeFonts(fonts: ThemeFonts, size: number, role: keyof ThemeFonts): string {
  return `${size}px ${fonts[role]}`;
}

/** Fit a single line to `maxWidth` by shrinking from `maxSize` down to `minSize`. */
export function fitFontSize(
  measure: (size: number) => number,
  maxWidth: number,
  maxSize: number,
  minSize: number,
): number {
  let size = maxSize;
  while (size > minSize && measure(size) > maxWidth) size -= 1;
  return Math.max(minSize, size);
}
