/**
 *
 * TASK: register THREE Unit/Gear printings that consume the Round 79 static
 * Might scopes (`otherFriendlyUnits` / `allFriendlyUnits` /
 * `otherFriendlyUnitsAt`, incl. `amountWhenEmpowered` and
 * `targetMustBe: "buffed" | "empowered"`) — see
 * `permanent-modifier.ts` and `cards-r79-scope.ts`.
 *
 * CENSUS RESULT: ZERO deliverable printings. The pinned snapshot
 * unregistered Unit/Gear whose printed static Might clause is expressible by
 * that closed vocabulary:
 *
 *  - The three scopes were already drained by R79 (`cards-r79-scope.ts`:
 *    Baron Nashor / Rage Amplifier / Aurok General / Lee Sin Centered) and R80
 *    (`cards-r80-scope.ts`: Baron Nashor Ultimate).
 *  - The only remaining group-wide static Might clauses need a TARGET filter
 *    the vocabulary does not have (Mech tag / token flag), an XP gate that
 *    `permanentMightBonus` cannot read, or belong to a non-Unit/Gear type.
 *
 * The three closest printings are listed in
 * `R83CCSCOPEA_BLOCKED_PRINTINGS` with the exact missing shape. Registering any
 * of them under `allFriendlyUnits` would buff Units the print excludes — the
 * faked.
 *
 * This module registers NOTHING (no CardDefinition, no aura). It exists so the
 * integrator's per-slot wiring stays uniform: `registerR83ccscopea()` is an
 * idempotent, side-effect-free hook. The behaviour test
 * `packages/core/tests/round83ccscopea.test.ts` pins the census — in
 * particular that no broad aura sneaks in for the three blocked printings.
 *
 * Boundary unchanged (R79/R80): a printed clause with NO "this turn" wording is
 * a PERMANENT modifier; it is never stored on `CardInstance.modifiers` and is
 * re-derived from the Board on every `effectiveMight()` read (143.2.c,
 * 812.1/812.2).
 */
import { permanentMightAurasFor } from "./permanent-modifier.js";

/** Machine-readable reason a printing cannot be registered this round. */
export type R83CcscopeaGap =
  | "needs-tag-filter" // "Your Mechs have +N [M]" — target-side tag filter
  | "needs-token-filter" // "Your token units have +N [M]" — token-flag filter
  | "needs-xp-gate" // "[Level N][>] Your units have +N [M]" — XP gate
  | "not-unit-or-gear"; // source is not a Board Unit/Gear the aura can key on

export interface R83CcscopeaBlockedPrinting {
  readonly entityId: string;
  readonly name: string;

  readonly printingId: string;
  readonly cardType: "Unit" | "Gear" | "Legend" | "Battlefield";
  /** Printed text of the offending static clause (verbatim snapshot). */
  readonly printedClause: string;
  readonly gap: R83CcscopeaGap;
}

/**
 * Every Unit/Gear printing inspected and rejected, with the exact missing
 * shape. Kept as data (not a comment) so the test can assert that none of them
 * ever receives a broad `allFriendlyUnits` / `otherFriendlyUnits` aura.
 */
export const R83CCSCOPEA_BLOCKED_PRINTINGS: readonly R83CcscopeaBlockedPrinting[] =
  Object.freeze([
    // Rumble Scrapper (sfd-089-221) was the first entry here ("Your Mechs have +1 [M]
    // (including me).", gap "needs-tag-filter"). RUMBLE-1 closed that gap: the
    // `{ kind: "friendlyUnitsWithTag", tag: "Mech", range: "anywhere" }` scope (Round 84
    // E2) expresses it, and the card is registered in cards-rumble-scrapper.ts. It no
    // longer belongs in the "cannot be expressed" census.
    // Soul Shepherd (unl-077-219) was the third entry here ("Your token units
    // have +1 [M]", gap "needs-token-filter"). Round 84 E2 closed that gap by
    // adding the `{ kind: "friendlyTokenUnits", range }` scope to
    // `permanent-modifier.ts`, and R85 batch 20 registers the card against it —
    // so the printing no longer belongs in the "cannot be expressed" census.
    // Master Yi Wuju Master (unl-191-219) was the last entry here ("[Level 6][>]
    // Your units have +1 [M]", gap "needs-xp-gate"). LEGEND-25 / MYI-2 closed that
    // gap: `PermanentMightAura.minControllerXp` (824.1.c) gates the source's
    // controller XP, and the card is registered in cards-legend-batch25.ts — so it
    // no longer belongs in the "cannot be expressed" census.
  ]);

/**
 * Entity ids this module registers. Empty by construction: the census found no
 * printing the current scope vocabulary can express without changing its
 * affected set (see the module header). The round therefore delivers 0 cards
 * rather than 3 over-buffing ones.
 */
export const R83CCSCOPEA_ENTITY_IDS: readonly string[] = Object.freeze([]);

/**
 *
 * Idempotent and side-effect free: it registers no CardDefinition and no
 * `PermanentMightAura`. It is a NO-OP by design, not a stub hiding a half-card
 * — `R83CCSCOPEA_ENTITY_IDS` is empty because every candidate printing would
 * change the affected set under the current closed vocabulary.
 *
 * Fails loud (never silently) if a blocked printing has somehow acquired an
 * aura or a definition: that would mean a broad `allFriendlyUnits` /
 * `otherFriendlyUnits` registration was added for a print whose text restricts
 * the group, which is exactly the semantic error this census prevents.
 */
export function registerR83ccscopea(): void {
  for (const blocked of R83CCSCOPEA_BLOCKED_PRINTINGS) {
    const auras = permanentMightAurasFor(blocked.entityId);
    if (auras.length > 0) {
      throw new Error(
        `registerR83ccscopea: ${blocked.entityId} (${blocked.printingId}) has a ` +
          `permanent-Might aura registered, but its printed clause ` +
          `"${blocked.printedClause}" needs ${blocked.gap}; the current ` +
          `PermanentMightScope vocabulary cannot express it without changing ` +
          `the affected set`,
      );
    }
  }
}
