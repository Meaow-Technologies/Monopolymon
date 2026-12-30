import { describe, expect, it } from "vitest";
import {
  BOARD_SIZE,
  BOARD_SPACES,
  calculateRent,
  CHANCE_POSITIONS,
  COMPANY_SPACES,
  createInitialProperties,
  getCompany,
  getUnmortgageCost,
  PROPERTY_GROUPS,
} from "../src/engine/index.js";

describe("board & rent calculations", () => {
  it("contains exactly 40 spaces, 28 companies, and 6 Chance squares", () => {
    expect(BOARD_SPACES).toHaveLength(BOARD_SIZE);
    expect(COMPANY_SPACES).toHaveLength(28);
    expect(CHANCE_POSITIONS).toEqual([2, 7, 17, 22, 33, 36]);
    expect(Object.keys(PROPERTY_GROUPS)).toHaveLength(10);
  });

  it("matches monopoly-game.io exact positions and prices for key brands", () => {
    expect(getCompany(1).name).toBe("Lidl");
    expect(getCompany(1).price).toBe(600);
    expect(getCompany(19).name).toBe("YouTube");
    expect(getCompany(19).price).toBe(2000);
    expect(getCompany(21).name).toBe("Qatar Airways");
    expect(getCompany(26).name).toBe("Amazon");
    expect(getCompany(31).name).toBe("Tesla");
    expect(getCompany(37).name).toBe("Apple");
    expect(getCompany(37).price).toBe(3500);
    expect(getCompany(39).name).toBe("Microsoft");
    expect(getCompany(39).price).toBe(4000);
  });

  it("doubles base rent on a full color group and breaks bonus when any lot is mortgaged", () => {
    const props = createInitialProperties();
    props[1]!.ownerId = "p1"; // Lidl (base $20)
    props[3]!.ownerId = "p1"; // Walmart (base $40)

    expect(calculateRent(1, props, 7)).toBe(40);
    expect(calculateRent(3, props, 7)).toBe(80);

    // Mortgaging Walmart breaks Lidl's double rent (monopoly-game.io rule)
    props[3]!.mortgaged = true;
    expect(calculateRent(1, props, 7)).toBe(20);
    expect(calculateRent(3, props, 7)).toBe(0);
  });

  it("uses exact building rent table up to Corporation (level 5)", () => {
    const props = createInitialProperties();
    props[37]!.ownerId = "p1"; // Apple
    props[39]!.ownerId = "p1"; // Microsoft
    props[39]!.buildingLevel = 5;

    expect(calculateRent(39, props, 7)).toBe(20000);
    props[39]!.buildingLevel = 3;
    expect(calculateRent(39, props, 7)).toBe(14000);
  });

  it("calculates Finance rent using unmortgaged count only", () => {
    const props = createInitialProperties();
    for (const pos of [5, 15, 25, 35]) props[pos]!.ownerId = "p1";
    expect(calculateRent(5, props, 7)).toBe(2000);

    props[35]!.mortgaged = true;
    expect(calculateRent(5, props, 7)).toBe(1000);
  });

  it("calculates Industry rent as 100x (1) or 250x (2) dice total", () => {
    const props = createInitialProperties();
    props[12]!.ownerId = "p1"; // DHL
    expect(calculateRent(12, props, 7)).toBe(700);

    props[28]!.ownerId = "p1"; // FedEx
    expect(calculateRent(12, props, 7)).toBe(1750);
    expect(calculateRent(28, props, 12)).toBe(3000);

    props[28]!.mortgaged = true;
    expect(calculateRent(12, props, 7)).toBe(700);
  });

  it("computes unmortgage cost as 60% of purchase price", () => {
    expect(getUnmortgageCost(getCompany(1))).toBe(360);
    expect(getUnmortgageCost(getCompany(5))).toBe(1200);
    expect(getUnmortgageCost(getCompany(39))).toBe(2400);
  });
});
