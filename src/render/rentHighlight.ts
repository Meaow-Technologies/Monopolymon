import {
  countUnmortgagedInGroup,
  getCompany,
  groupHasMortgage,
  ownsFullGroup,
  type GameState,
} from "../engine/index.js";

/**
 * The rent tier that is currently collectable for a company.
 * Mirrors engine `calculateRent` plus the landing-rent skip rules in `actions.ts`:
 * unowned, mortgaged, or an owner in Jail means no rent is owed.
 */
export type ActiveRentTier =
  | { kind: "base" }
  | { kind: "full-group" }
  | { kind: "building"; level: number }
  | { kind: "finance"; count: number }
  | { kind: "industry"; count: number };

/**
 * Returns the rent tier that should be highlighted for the company at `position`,
 * or `null` when no rent is collectable (unowned, mortgaged, or owner in Jail).
 *
 * Buildable companies: `full-group` only when the owner holds the entire group with
 * no mortgaged lot in it; otherwise `base` when bare, or `building` at level 1-5.
 * Finance/Industry: the active count of the owner's unmortgaged companies in that group.
 */
export function getActiveRentTier(
  state: GameState | undefined,
  position: number,
): ActiveRentTier | null {
  const prop = state?.properties[position];
  if (!state || !prop || !prop.ownerId || prop.mortgaged) {
    return null;
  }

  const owner = state.players.find((player) => player.id === prop.ownerId);
  // A jailed owner collects no rent, so no rent tier is active.
  if (!owner || owner.inJail) {
    return null;
  }

  const company = getCompany(position);
  if (company.group === "finance") {
    const count = countUnmortgagedInGroup(state.properties, prop.ownerId, "finance");
    return count > 0 ? { kind: "finance", count } : null;
  }
  if (company.group === "industry") {
    const count = countUnmortgagedInGroup(state.properties, prop.ownerId, "industry");
    return count > 0 ? { kind: "industry", count } : null;
  }

  if (prop.buildingLevel > 0) {
    return { kind: "building", level: prop.buildingLevel };
  }

  const fullGroup =
    ownsFullGroup(state.properties, prop.ownerId, company.group) &&
    !groupHasMortgage(state.properties, company.group);
  return fullGroup ? { kind: "full-group" } : { kind: "base" };
}
