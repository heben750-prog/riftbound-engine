/**
 * Round 30 Stream C — real card consumers for the granted combat keywords.
 *
 * Before this round `grantKeyword` had no production caller at all: granted
 * [Ganking]/[Tank] existed only through direct test invocations, so the
 * "granted" branch of both mechanisms was an unused API. These three cards are
 * the closest printed consumers in the pinned 2026-09-09 snapshot and make the
 * grants real, playable paths:
 *
 *   Vault Breaker — unl-010-219 (Unleashed #010, Common, Fury). Spell.
 *     "[Action] Give a unit [Assault 2] and [Ganking] this turn."
 *     1 Energy + 1 Fury Power.
 *     Full printed text implemented: `grantAssault(2)` + `grantKeyword(
 *     "Ganking", "untilEndOfTurn")` on the chosen Board Unit.
 *
 *   Block — ogn-057-298 (Origins #057, Uncommon, Calm). Spell.
 *     "[Hidden] [Action] Give a unit [Shield 3] and [Tank] this turn."
 *     2 Energy, no Power.
 *     The [Action] mode is fully implemented: `grantShield(3)` +
 *     `grantKeyword("Tank", "untilEndOfTurn")`. The [Hidden] play mode is NOT
 *     implemented (the engine's hide path is Unit-only), recorded as
 *     supportNotes → this CARD stays PARTIAL; the granted [Tank] mechanism it
 *     exercises is unaffected.
 *
 *   Dune Surfer — ven-004-166 (Vendetta #004, Common, Fury). Unit.
 *     "You ignore [Tank] while assigning combat damage here."
 *     3 Energy, 3 Might.
 *     The static ability is implemented by tank.ts::IGNORE_TANK_ENTITY_IDS +
 *     ignoresTankWhileAssigning, consumed by combat.ts::resolveCombat. No
 *     resolve/triggered behaviour of its own.
 */
import type { CardDefinition, TargetSpec } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { findUnit, grantAssault, grantKeyword, grantShield } from "./effects.js";
import { isUnitInstance } from "./unit-type.js";

/** A Board Unit (Base or Battlefield), never a facedown card (811.1.c.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit) return undefined;
  if (!isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** 355.9: "a unit" — either controller's Board Unit. */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

export const VAULT_BREAKER_ENTITY_ID = "Vault Breaker::Spell";

export const VaultBreaker: CardDefinition = {
  entityId: VAULT_BREAKER_ENTITY_ID,
  name: "Vault Breaker",
  cardType: "Spell",
  timing: ["action"],
  // unl-010-219: 1 Energy + 1 Fury Power.
  cost: { energy: 1, powerAmount: 1, powerDomain: "Fury" },
  targets: [anyBoardUnit],
  requires: ["targeting", "assault", "ganking", "temporary-modifier", "turn-expiration", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "unl-010-219; [Action] 159.2.a; 355.9 targeting; 807.2 granted Assault; " +
    "810/144.4.c granted Ganking; 801.3 / 317.2.c 'this turn' expiry; " +
    "131.2 / 163 cost.",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId ? boardUnit(state, targetId) : undefined;
    if (!unit || !targetId) {
      ctx.log("Vault Breaker: target mistargeted — instructions ignored (359.3.e.5)");
      return;
    }
    grantAssault(state, targetId, 2, "untilEndOfTurn", VAULT_BREAKER_ENTITY_ID, item.instanceId);
    grantKeyword(state, targetId, "Ganking", "untilEndOfTurn", VAULT_BREAKER_ENTITY_ID, item.instanceId);
    ctx.log(`Vault Breaker: ${targetId} gains [Assault 2] and [Ganking] this turn`);
  },
};

export const BLOCK_ENTITY_ID = "Block::Spell";

export const Block: CardDefinition = {
  entityId: BLOCK_ENTITY_ID,
  name: "Block",
  cardType: "Spell",
  // Batch L: the [Hidden] mode is registered (hidden.ts allow-list); the target is chosen when played from facedown.
  timing: ["action"],
  // ogn-057-298: 2 Energy, no Power.
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [anyBoardUnit],
  requires: ["hidden", "targeting", "shield", "tank", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "ogn-057-298; [Action] 159.2.a; 355.9 targeting; 814.2 granted Shield 3; " +
    "815.1 granted Tank; 801.3 / 317.2.c 'this turn' expiry; 131.2 (2 Energy). " +
    "core-20261009: [Hidden] play mode implemented (107.3.a-d, 811.1.b-c, 811.6, 422.4; hidden.ts allow-list).",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId ? boardUnit(state, targetId) : undefined;
    if (!unit || !targetId) {
      ctx.log("Block: target mistargeted — instructions ignored (359.3.e.5)");
      return;
    }
    grantShield(state, targetId, 3, "untilEndOfTurn", BLOCK_ENTITY_ID, item.instanceId);
    grantKeyword(state, targetId, "Tank", "untilEndOfTurn", BLOCK_ENTITY_ID, item.instanceId);
    ctx.log(`Block: ${targetId} gains [Shield 3] and [Tank] this turn`);
  },
};

export const DUNE_SURFER_ENTITY_ID = "Dune Surfer::Unit";

export const DuneSurfer: CardDefinition = {
  entityId: DUNE_SURFER_ENTITY_ID,
  name: "Dune Surfer",
  cardType: "Unit",
  // ven-004-166: 3 Energy, no Power, 3 Might, Fury.
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  // The ignore-Tank ability is a static, location-scoped permission read by
  // tank.ts / combat.ts; it is not a `requires` mechanic tag.
  requires: [],
  supportNotes: [],
  ruleBasis:
    "ven-004-166; 'You ignore [Tank] while assigning combat damage here' " +
    "(764-767 Ignoring Effects; 467.2.c damage assignment; 815 Tank); " +
    "131.2 (3 Energy), 148.2 (Unit), 143.2 (3 Might), 108.3 (Board zone).", // RULE-DELETED-IN-1.5: 待语义复核
  // A Unit is not a spell: the printed ability is continuous/static.
  resolve: () => {},
};

/** Register the three real consumers (idempotent). */
export function registerCombatKeywordCards(): void {
  if (!hasCardDefinition(VAULT_BREAKER_ENTITY_ID)) registerCard(VaultBreaker);
  if (!hasCardDefinition(BLOCK_ENTITY_ID)) registerCard(Block);
  if (!hasCardDefinition(DUNE_SURFER_ENTITY_ID)) registerCard(DuneSurfer);
}

registerCombatKeywordCards();
