import type {
  BoardSpace,
  ColorGroupInfo,
  CompanySpace,
  PropertyGroupId,
  PropertyState,
} from "./types.js";

/** Total number of spaces on the board. */
export const BOARD_SIZE = 40;

/** Key fixed corner & special positions. */
export const POSITION_GO = 0;
export const POSITION_INCOME_TAX = 4;
export const POSITION_JAIL = 10;
export const POSITION_CASINO = 20;
export const POSITION_GO_TO_JAIL = 30;
export const POSITION_LUXURY_TAX = 38;

/** All 10 industry/color groups matching monopoly-game.io/en. */
export const PROPERTY_GROUPS: Record<PropertyGroupId, ColorGroupInfo> = {
  supermarkets: {
    id: "supermarkets",
    name: "Supermarkets",
    hexColor: "#8B4513",
    buildCost: 500,
    buildable: true,
    positions: [1, 3],
  },
  apparel: {
    id: "apparel",
    name: "Apparel & Cosmetics",
    hexColor: "#5BC0EB",
    buildCost: 500,
    buildable: true,
    positions: [6, 8, 9],
  },
  cafes: {
    id: "cafes",
    name: "Cafes & Restaurants",
    hexColor: "#D93A96",
    buildCost: 1000,
    buildable: true,
    positions: [11, 13, 14],
  },
  social: {
    id: "social",
    name: "Social Networks",
    hexColor: "#F7941D",
    buildCost: 1000,
    buildable: true,
    positions: [16, 18, 19],
  },
  airlines: {
    id: "airlines",
    name: "Airlines",
    hexColor: "#ED1B24",
    buildCost: 1500,
    buildable: true,
    positions: [21, 23, 24],
  },
  marketplaces: {
    id: "marketplaces",
    name: "Marketplaces",
    hexColor: "#EAB308",
    buildCost: 1500,
    buildable: true,
    positions: [26, 27, 29],
  },
  automotive: {
    id: "automotive",
    name: "Automotive",
    hexColor: "#1FB25A",
    buildCost: 2000,
    buildable: true,
    positions: [31, 32, 34],
  },
  technology: {
    id: "technology",
    name: "Technology",
    hexColor: "#0072BB",
    buildCost: 2000,
    buildable: true,
    positions: [37, 39],
  },
  finance: {
    id: "finance",
    name: "Finance",
    hexColor: "#475569",
    buildCost: null,
    buildable: false,
    positions: [5, 15, 25, 35],
  },
  industry: {
    id: "industry",
    name: "Industry",
    hexColor: "#64748B",
    buildCost: null,
    buildable: false,
    positions: [12, 28],
  },
};

/** Finance rent table indexed by count of unmortgaged Finance companies owned (1..4). */
export const FINANCE_RENT_BY_COUNT: readonly [0, 250, 500, 1000, 2000] = [
  0, 250, 500, 1000, 2000,
];

/**
 * Industry (utility) dice multipliers matching monopoly-game.io/en:
 * 100x dice roll for 1 unmortgaged company, 250x for both.
 */
export const INDUSTRY_MULTIPLIER_ONE = 100;
export const INDUSTRY_MULTIPLIER_BOTH = 250;

/** Complete 40-space board matching monopoly-game.io/en verbatim. */
export const BOARD_SPACES: readonly BoardSpace[] = [
  { position: 0, kind: "go", name: "GO" },
  {
    position: 1,
    kind: "company",
    id: "lidl",
    name: "Lidl",
    group: "supermarkets",
    price: 600,
    mortgageValue: 300,
    buildCost: 500,
    rentTable: [20, 100, 300, 900, 1600, 2500],
    profile: { founded: 1930, sector: "Discount Supermarket", headquarters: "Neckarsulm, Germany" },
  },
  { position: 2, kind: "chance", name: "Chance" },
  {
    position: 3,
    kind: "company",
    id: "walmart",
    name: "Walmart",
    group: "supermarkets",
    price: 600,
    mortgageValue: 300,
    buildCost: 500,
    rentTable: [40, 200, 600, 1800, 3200, 4500],
    profile: { founded: 1962, sector: "Retail, Supermarkets", headquarters: "Bentonville, Arkansas" },
  },
  { position: 4, kind: "tax", name: "Income Tax", amount: 2000 },
  {
    position: 5,
    kind: "company",
    id: "visa",
    name: "Visa",
    group: "finance",
    price: 2000,
    mortgageValue: 1000,
    buildCost: null,
    rentTable: null,
    profile: { founded: 1958, sector: "Payment Processing", headquarters: "San Francisco, California" },
  },
  {
    position: 6,
    kind: "company",
    id: "nike",
    name: "Nike",
    group: "apparel",
    price: 1000,
    mortgageValue: 500,
    buildCost: 500,
    rentTable: [60, 300, 900, 2700, 4000, 5500],
    profile: { founded: 1964, sector: "Sportswear, Footwear", headquarters: "Beaverton, Oregon" },
  },
  { position: 7, kind: "chance", name: "Chance" },
  {
    position: 8,
    kind: "company",
    id: "zara",
    name: "Zara",
    group: "apparel",
    price: 1000,
    mortgageValue: 500,
    buildCost: 500,
    rentTable: [60, 300, 900, 2700, 4000, 5500],
    profile: { founded: 1975, sector: "Fast Fashion, Retail", headquarters: "Arteixo, Spain" },
  },
  {
    position: 9,
    kind: "company",
    id: "adidas",
    name: "Adidas",
    group: "apparel",
    price: 1200,
    mortgageValue: 600,
    buildCost: 500,
    rentTable: [80, 400, 1000, 3000, 4500, 6000],
    profile: { founded: 1949, sector: "Sportswear, Footwear", headquarters: "Herzogenaurach, Germany" },
  },
  { position: 10, kind: "jail", name: "Jail" },
  {
    position: 11,
    kind: "company",
    id: "mcdonalds",
    name: "McDonald's",
    group: "cafes",
    price: 1400,
    mortgageValue: 700,
    buildCost: 1000,
    rentTable: [100, 500, 1500, 4500, 6250, 7500],
    profile: { founded: 1940, sector: "Fast Food", headquarters: "Chicago, Illinois" },
  },
  {
    position: 12,
    kind: "company",
    id: "dhl",
    name: "DHL",
    group: "industry",
    price: 1500,
    mortgageValue: 750,
    buildCost: null,
    rentTable: null,
    profile: { founded: 1969, sector: "Logistics, Courier", headquarters: "Bonn, Germany" },
  },
  {
    position: 13,
    kind: "company",
    id: "starbucks",
    name: "Starbucks",
    group: "cafes",
    price: 1400,
    mortgageValue: 700,
    buildCost: 1000,
    rentTable: [100, 500, 1500, 4500, 6250, 7500],
    profile: { founded: 1971, sector: "Coffeehouse, Retail", headquarters: "Seattle, Washington" },
  },
  {
    position: 14,
    kind: "company",
    id: "kfc",
    name: "KFC",
    group: "cafes",
    price: 1600,
    mortgageValue: 800,
    buildCost: 1000,
    rentTable: [120, 600, 1800, 5000, 7000, 9000],
    profile: { founded: 1952, sector: "Fast Food", headquarters: "Louisville, Kentucky" },
  },
  {
    position: 15,
    kind: "company",
    id: "mastercard",
    name: "Mastercard",
    group: "finance",
    price: 2000,
    mortgageValue: 1000,
    buildCost: null,
    rentTable: null,
    profile: { founded: 1966, sector: "Payment Processing", headquarters: "Purchase, New York" },
  },
  {
    position: 16,
    kind: "company",
    id: "instagram",
    name: "Instagram",
    group: "social",
    price: 1800,
    mortgageValue: 900,
    buildCost: 1000,
    rentTable: [140, 700, 2000, 5500, 7500, 9500],
    profile: { founded: 2010, sector: "Social Media", headquarters: "Menlo Park, California" },
  },
  { position: 17, kind: "chance", name: "Chance" },
  {
    position: 18,
    kind: "company",
    id: "tiktok",
    name: "TikTok",
    group: "social",
    price: 1800,
    mortgageValue: 900,
    buildCost: 1000,
    rentTable: [140, 700, 2000, 5500, 7500, 9500],
    profile: { founded: 2016, sector: "Short-Form Video, Social Media", headquarters: "Singapore / Culver City" },
  },
  {
    position: 19,
    kind: "company",
    id: "youtube",
    name: "YouTube",
    group: "social",
    price: 2000,
    mortgageValue: 1000,
    buildCost: 1000,
    rentTable: [160, 800, 2200, 6000, 8000, 10000],
    profile: { founded: 2005, sector: "Video Streaming, Advertising", headquarters: "San Bruno, California" },
  },
  { position: 20, kind: "casino", name: "Casino" },
  {
    position: 21,
    kind: "company",
    id: "qatar-airways",
    name: "Qatar Airways",
    group: "airlines",
    price: 2200,
    mortgageValue: 1100,
    buildCost: 1500,
    rentTable: [180, 900, 2500, 7000, 8750, 10500],
    profile: { founded: 1993, sector: "Commercial Aviation", headquarters: "Doha, Qatar" },
  },
  { position: 22, kind: "chance", name: "Chance" },
  {
    position: 23,
    kind: "company",
    id: "ryanair",
    name: "Ryanair",
    group: "airlines",
    price: 2200,
    mortgageValue: 1100,
    buildCost: 1500,
    rentTable: [180, 900, 2500, 7000, 8750, 10500],
    profile: { founded: 1984, sector: "Low-Cost Aviation", headquarters: "Swords, Ireland" },
  },
  {
    position: 24,
    kind: "company",
    id: "turkish-airlines",
    name: "Turkish Airlines",
    group: "airlines",
    price: 2400,
    mortgageValue: 1200,
    buildCost: 1500,
    rentTable: [200, 1000, 3000, 7500, 9250, 11000],
    profile: { founded: 1933, sector: "Commercial Aviation", headquarters: "Istanbul, Turkey" },
  },
  {
    position: 25,
    kind: "company",
    id: "paypal",
    name: "PayPal",
    group: "finance",
    price: 2000,
    mortgageValue: 1000,
    buildCost: null,
    rentTable: null,
    profile: { founded: 1998, sector: "Digital Payments, Fintech", headquarters: "San Jose, California" },
  },
  {
    position: 26,
    kind: "company",
    id: "amazon",
    name: "Amazon",
    group: "marketplaces",
    price: 2600,
    mortgageValue: 1300,
    buildCost: 1500,
    rentTable: [220, 1100, 3300, 8000, 9750, 11500],
    profile: { founded: 1994, sector: "E-commerce, Logistics, Cloud", headquarters: "Seattle, Washington" },
  },
  {
    position: 27,
    kind: "company",
    id: "aliexpress",
    name: "AliExpress",
    group: "marketplaces",
    price: 2600,
    mortgageValue: 1300,
    buildCost: 1500,
    rentTable: [220, 1100, 3300, 8000, 9750, 11500],
    profile: { founded: 2010, sector: "Cross-Border E-commerce", headquarters: "Hangzhou, China" },
  },
  {
    position: 28,
    kind: "company",
    id: "fedex",
    name: "FedEx",
    group: "industry",
    price: 1500,
    mortgageValue: 750,
    buildCost: null,
    rentTable: null,
    profile: { founded: 1971, sector: "Courier, Logistics", headquarters: "Memphis, Tennessee" },
  },
  {
    position: 29,
    kind: "company",
    id: "ebay",
    name: "eBay",
    group: "marketplaces",
    price: 2800,
    mortgageValue: 1400,
    buildCost: 1500,
    rentTable: [240, 1200, 3600, 8500, 10250, 12000],
    profile: { founded: 1995, sector: "Online Auctions, E-commerce", headquarters: "San Jose, California" },
  },
  { position: 30, kind: "go_to_jail", name: "Go To Jail" },
  {
    position: 31,
    kind: "company",
    id: "tesla",
    name: "Tesla",
    group: "automotive",
    price: 3000,
    mortgageValue: 1500,
    buildCost: 2000,
    rentTable: [260, 1300, 3900, 9000, 11000, 12750],
    profile: { founded: 2003, sector: "Electric Vehicles, Energy", headquarters: "Austin, Texas" },
  },
  {
    position: 32,
    kind: "company",
    id: "bmw",
    name: "BMW",
    group: "automotive",
    price: 3000,
    mortgageValue: 1500,
    buildCost: 2000,
    rentTable: [260, 1300, 3900, 9000, 11000, 12750],
    profile: { founded: 1916, sector: "Luxury Automotive", headquarters: "Munich, Germany" },
  },
  { position: 33, kind: "chance", name: "Chance" },
  {
    position: 34,
    kind: "company",
    id: "toyota",
    name: "Toyota",
    group: "automotive",
    price: 3200,
    mortgageValue: 1600,
    buildCost: 2000,
    rentTable: [280, 1500, 4500, 10000, 12000, 14000],
    profile: { founded: 1937, sector: "Automotive Manufacturing", headquarters: "Toyota City, Japan" },
  },
  {
    position: 35,
    kind: "company",
    id: "revolut",
    name: "Revolut",
    group: "finance",
    price: 2000,
    mortgageValue: 1000,
    buildCost: null,
    rentTable: null,
    profile: { founded: 2015, sector: "Digital Banking, Fintech", headquarters: "London, United Kingdom" },
  },
  { position: 36, kind: "chance", name: "Chance" },
  {
    position: 37,
    kind: "company",
    id: "apple",
    name: "Apple",
    group: "technology",
    price: 3500,
    mortgageValue: 1750,
    buildCost: 2000,
    rentTable: [350, 1750, 5000, 11000, 13000, 15000],
    profile: { founded: 1976, sector: "Consumer Technology, Software", headquarters: "Cupertino, California" },
  },
  { position: 38, kind: "tax", name: "Luxury Tax", amount: 1000 },
  {
    position: 39,
    kind: "company",
    id: "microsoft",
    name: "Microsoft",
    group: "technology",
    price: 4000,
    mortgageValue: 2000,
    buildCost: 2000,
    rentTable: [500, 2000, 6000, 14000, 17000, 20000],
    profile: { founded: 1975, sector: "Software, Cloud Computing", headquarters: "Redmond, Washington" },
  },
];

/** All 28 buyable company spaces. */
export const COMPANY_SPACES: readonly CompanySpace[] = BOARD_SPACES.filter(
  (s): s is CompanySpace => s.kind === "company",
);

/** All 6 Chance square positions. */
export const CHANCE_POSITIONS: readonly number[] = BOARD_SPACES.filter(
  (s) => s.kind === "chance",
).map((s) => s.position);

/** Returns a board space by position (wraps mod 40). */
export function getSpace(position: number): BoardSpace {
  const normalized = ((position % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
  const space = BOARD_SPACES[normalized];
  if (!space) {
    throw new Error(`Invalid board position: ${position}`);
  }
  return space;
}

/** Returns a company space by position, or throws if not a company. */
export function getCompany(position: number): CompanySpace {
  const space = getSpace(position);
  if (space.kind !== "company") {
    throw new Error(`Board position ${position} (${space.name}) is not a company`);
  }
  return space;
}

/** Looks up a company by id or case-insensitive name. */
export function findCompany(query: string): CompanySpace | undefined {
  const q = query.trim().toLowerCase();
  return COMPANY_SPACES.find(
    (c) => c.id === q || c.name.toLowerCase() === q || c.name.toLowerCase().includes(q),
  );
}

/** Creates the initial unowned property state map for all 28 companies. */
export function createInitialProperties(): Record<number, PropertyState> {
  const props: Record<number, PropertyState> = {};
  for (const company of COMPANY_SPACES) {
    props[company.position] = {
      position: company.position,
      ownerId: null,
      buildingLevel: 0,
      mortgaged: false,
      mortgageRoundsLeft: null,
    };
  }
  return props;
}

/** True if the owner holds every company in the specified group (regardless of mortgage status). */
export function ownsFullGroup(
  properties: Record<number, PropertyState>,
  ownerId: string,
  group: PropertyGroupId,
): boolean {
  const info = PROPERTY_GROUPS[group];
  return info.positions.every((pos) => properties[pos]?.ownerId === ownerId);
}

/** True if any property in the specified group is currently mortgaged. */
export function groupHasMortgage(
  properties: Record<number, PropertyState>,
  group: PropertyGroupId,
): boolean {
  const info = PROPERTY_GROUPS[group];
  return info.positions.some((pos) => properties[pos]?.mortgaged === true);
}

/** True if any property in the specified group currently has at least one building. */
export function groupHasBuildings(
  properties: Record<number, PropertyState>,
  group: PropertyGroupId,
): boolean {
  const info = PROPERTY_GROUPS[group];
  return info.positions.some((pos) => (properties[pos]?.buildingLevel ?? 0) > 0);
}

/** Returns how many unmortgaged companies in a group a given owner holds. */
export function countUnmortgagedInGroup(
  properties: Record<number, PropertyState>,
  ownerId: string,
  group: PropertyGroupId,
): number {
  const info = PROPERTY_GROUPS[group];
  return info.positions.filter((pos) => {
    const p = properties[pos];
    return p?.ownerId === ownerId && !p.mortgaged;
  }).length;
}

/** Returns the cost to unmortgage a company (mortgage value + 10% of purchase price = 60%). */
export function getUnmortgageCost(company: CompanySpace): number {
  return Math.round(company.price * 0.6);
}

/**
 * Calculates the rent owed when landing on an owned, unmortgaged company.
 * Follows monopoly-game.io/en rules:
 * - Bare lot: base rent.
 * - Full color group with NO mortgaged properties in the group: 2x base rent.
 * - Buildings (1-5): value from rentTable.
 * - Finance: $250 / $500 / $1,000 / $2,000 by count of unmortgaged Finance owned.
 * - Industry: 100x dice total (1 unmortgaged) or 250x dice total (2 unmortgaged).
 */
export function calculateRent(
  position: number,
  properties: Record<number, PropertyState>,
  diceTotal: number,
): number {
  const company = getCompany(position);
  const prop = properties[position];
  if (!prop || !prop.ownerId || prop.mortgaged) {
    return 0;
  }

  if (company.group === "finance") {
    const count = countUnmortgagedInGroup(properties, prop.ownerId, "finance");
    return FINANCE_RENT_BY_COUNT[count as 0 | 1 | 2 | 3 | 4] ?? 0;
  }

  if (company.group === "industry") {
    const count = countUnmortgagedInGroup(properties, prop.ownerId, "industry");
    if (count >= 2) return diceTotal * INDUSTRY_MULTIPLIER_BOTH;
    if (count === 1) return diceTotal * INDUSTRY_MULTIPLIER_ONE;
    return 0;
  }

  const table = company.rentTable!;
  if (prop.buildingLevel > 0) {
    return table[prop.buildingLevel];
  }

  const hasMonopoly = ownsFullGroup(properties, prop.ownerId, company.group);
  const anyMortgaged = groupHasMortgage(properties, company.group);
  // monopoly-game.io rule: a single mortgaged lot breaks double rent for the whole group
  return hasMonopoly && !anyMortgaged ? table[0] * 2 : table[0];
}

/** Computes the clockwise next position matching a predicate (returns wrapped position and whether GO was passed). */
export function findNextPosition(
  from: number,
  predicate: (pos: number) => boolean,
): { position: number; passedGo: boolean } {
  for (let step = 1; step <= BOARD_SIZE; step++) {
    const pos = (from + step) % BOARD_SIZE;
    if (predicate(pos)) {
      return { position: pos, passedGo: from + step >= BOARD_SIZE };
    }
  }
  return { position: from, passedGo: false };
}

/** Moves forward by `steps` spaces and indicates whether GO was passed (landing on GO counts as passed). */
export function advanceBy(
  from: number,
  steps: number,
): { position: number; passedGo: boolean } {
  const raw = from + steps;
  return {
    position: ((raw % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE,
    passedGo: steps > 0 && raw >= BOARD_SIZE,
  };
}

/** Moves directly to a target square clockwise, reporting whether GO was passed. */
export function advanceTo(
  from: number,
  target: number,
): { position: number; passedGo: boolean } {
  const normTarget = ((target % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
  return {
    position: normTarget,
    passedGo: normTarget < from,
  };
}
