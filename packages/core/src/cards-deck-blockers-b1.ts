/**
 * Deck-blocker batch B1 (registered, pins untouched) — two Gear from the
 * Ornn / Master Yi acceptance decks that need NO new mechanic:
 *
 *   1. Forgefire Cape — sfd-190-221. Gear, Signature Epic, Calm + Mind.
 *      "[Unique] (Your deck can have only 1 card with this name.)
 *       [Equip] :rb_rune_rainbow: (Attach this to a unit you control.)"
 *      → printed Might Bonus +3 (official gallery SFD-190/221); Equip
 *        uses the same cost shape as Spinning Axe. The attached effect is
 *        recorded separately in the card data. [Unique] is a deck constraint
 *        effect (825.3 / 825.4); it is represented by the constructed-deck
 *        metadata in `cards-unique.ts::UNIQUE_CARDS`, NOT by a field on the
 *        definition (there is no such field, and none is invented here).
 *
 *   2. Shurelya's Requiem — sfd-192-221. Gear, Signature Epic, Calm + Mind.
 *      "[Unique] (…) [Equip] :rb_rune_rainbow: (…)
 *       When you play this, ready your units."
 *      → `triggeredAbilities` with `when: "played"` (383.4.a.2 Play Effect),
 *        resolving through the single Ready primitive `effects.ts::readyUnit`
 *        (416.1) over the controller's Board Units. "your units" = every Board
 *        Unit controlled by the controller, Base plus every Battlefield
 *        (355.9.a.1); Gear are excluded (148.2). Already-ready is a no-op
 *        (415.1.c). This mirrors On the Hunt / Raucous Anthem, which use the
 *        same set-and-ready scan; no declarative op is needed.
 *
 * Entity ids: `Forgefire Cape::Gear` and `Shurelyas Requiem::Gear` are the
 * canonical printing ids (canonical-entity-ids.ts), the same strings
 * `UNIQUE_CARDS` already uses. The apostrophe is dropped from the id, as in
 * every other canonical id.
 *
 * Registered by `registerDeckBlockersB1()` (idempotent), wired from cards-real.ts.
 * This batch does NOT touch any census / coverage pin: registering these two
 * definitions changes `allCardDefinitions()` (owner-controlled, see
 * `registerMindsplitter` in cards-look-hand.ts).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { dealDamageEach, findUnit, readyUnit } from "./effects.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isFaceUpUnit, isUnitInstance } from "./unit-type.js";

// ─── Forgefire Cape (sfd-190-221) ────────────────────────────

export const FORGEFIRE_CAPE_ENTITY_ID = "Forgefire Cape::Gear";

export const ForgefireCape: CardDefinition = {
  entityId: FORGEFIRE_CAPE_ENTITY_ID,
  name: "Forgefire Cape",
  cardType: "Gear",
  // 131.2: 4 Energy + 2 Power. 135.2.e.6.c: each Power may be paid with either
  // Domain of the card (Calm or Mind).
  cost: {
    energy: 4,
    powerAmount: 2,
    powerDomain: "Calm",
    powerDomains: ["Calm", "Mind"],
  },
  gear: {
    // Official gallery SFD-190/221 mightBonus.value.id; CR 137.
    mightBonus: 3,
    // 818.1.c.2: [Equip] :rb_rune_rainbow: — one Rune of any type (Universal),
    // same shape as Spinning Axe's Equip.
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Universal" },
  },
  targets: [],
  requires: ["gear", "equip-attach", "power-payment"],
  triggeredAbilities: (["attacked", "defend"] as const).map(when => ({
    when, appendedToBearer: true, captureEventBattlefield: true,
    ruleBasis: "SFD-190/221, 136.2.c, 383.4.e, 715.1: deal two to enemy units here.",
    resolve: ({ state, item }) => {
      const bearer = findUnit(state, item.triggerBearerInstanceId!);
      const field = bearer ? bearer.battlefieldIndex : item.triggerEventBattlefieldIndex;
      if (field === undefined) return;
      const enemies = state.battlefields[field]!.units.filter(unit => isFaceUpUnit(unit) && unit.controllerId !== item.controllerId);
      dealDamageEach(state, enemies.map(unit => unit.instanceId), { sourceObjectId: item.triggerBearerInstanceId!, sourceType: "ability",
        responsiblePlayerId: item.controllerId, baseAmount: 2, originatingEffectId: item.entityId, damageProperties: {} });
    },
  })),
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-190-221; 131.2 (4 Energy + 2 Power), 135.2.e.6.c (Calm or Mind), " +
    "818.1.c.2 ([Equip] :rb_rune_rainbow:), 434/435 (Attach/Detach), 825.1/825.3/825.4 ([Unique] is a " +
    "deck constraint with no gameplay effect; represented by cards-unique.ts::UNIQUE_CARDS metadata).",
  // Gear never resolves as a Chain item (Equip runs as an off-chain action).
  resolve: () => {},
};

// ─── Shurelya's Requiem (sfd-192-221) ────────────────────────

export const SHURELYAS_REQUIEM_ENTITY_ID = "Shurelyas Requiem::Gear";

/**
 * Every Board Unit controlled by `playerId`: Base plus every Battlefield
 * (355.9.a.1). Gear are excluded (148.2) — the Base array stores Units and Gear
 * together, so the cardType filter is required.
 */
function controlledBoardUnits(state: GameState, playerId: PlayerId): CardInstance[] {
  const units: CardInstance[] = [];
  for (const card of state.players[playerId].base) {
    if (isUnitInstance(card) && card.controllerId === playerId) units.push(card);
  }
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      if (unit.controllerId === playerId) units.push(unit);
    }
  }
  return units;
}

export const ShurelyasRequiem: CardDefinition = {
  entityId: SHURELYAS_REQUIEM_ENTITY_ID,
  name: "Shurelya's Requiem",
  cardType: "Gear",
  // 131.2: 4 Energy + 2 Power. 135.2.e.6.c: each Power may be paid with either
  // Domain of the card (Calm or Mind).
  cost: {
    energy: 4,
    powerAmount: 2,
    powerDomain: "Calm",
    powerDomains: ["Calm", "Mind"],
  },
  gear: {
    // Official gallery SFD-192/221 mightBonus.value.id; CR 137.
    mightBonus: 2,
    grantsLocalFriendlyGanking: true,
    // 818.1.c.2: [Equip] :rb_rune_rainbow: — one Rune of any type (Universal).
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Universal" },
  },
  targets: [],
  requires: ["gear", "equip-attach", "power-payment", "triggered-ability", "ready"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-192-221; 'When you play this, ready your units.' — 383.4.a.2 (Play Effect), " +
    "355.9.a.1 / 148.2 ('your units' = every controlled Board Unit, Gear excluded), 416.1 / 415.1.c " +
    "(Ready; already ready is a no-op), 818.1.c.2 ([Equip]), 135.2.e.6.c (Calm or Mind).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "sfd-192-221 — 'When you play this, ready your units.' (383.4.a.2 Play Effect; 416.1 Ready)",
      resolve: (ctx: ResolveContext) => {
        // Snapshot the set before any mutation (readying never changes membership).
        const units = controlledBoardUnits(ctx.state, ctx.item.controllerId);
        let readied = 0;
        for (const unit of units) {
          if (unit.exhausted) readied += 1;
          readyUnit(ctx.state, unit.instanceId);
        }
        ctx.log(
          `Shurelya's Requiem: readied ${readied} of ${units.length} controlled unit(s) (416.1; already ready = no-op)`,
        );
      },
    },
  ],
};

let registered = false;

/** Idempotent; wired from cards-real.ts (no import-time registration). */
export function registerDeckBlockersB1(): void {
  if (registered) return;
  registered = true;
  for (const def of [ForgefireCape, ShurelyasRequiem]) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
