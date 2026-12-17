/**
 * Round 25 Stream E — real [Mighty] consumer.
 *
 *   Fiora Victorious — ogn-232-298 (Origins #232, Rare, Order).
 *   Unit (Champion). Printed text:
 *     "While I'm [Mighty], I have [Deflect], [Ganking], and [Shield].
 *      (I'm Mighty while I have 5+ [M].)"
 *   Data (cards-20260909 snapshot, card-pool-entities.json):
 *     4 Energy, 0 Power, 4 Might, domain ["Order"].
 *
 * The printed ability is a CONTINUOUS static condition, not a triggered one:
 * the three keywords exist exactly while this Unit's effective Might is 5+
 * (mighty.ts::isMighty, the single live computation). Nothing is cached on the
 * CardInstance — the grant is re-evaluated on every keyword read, so a buff
 * that pushes Fiora to 5 Might turns Ganking on, and the same buff expiring in
 * the Ending Phase turns it off again with no bookkeeping.
 *
 * Wiring:
 *  - the card definition is registered in the shared `carddefs.ts` registry;
 *  - the static ability registers a `mighty.ts::mightyKeywordGrant`, consumed
 *    by `effects.ts::hasKeyword` (and therefore by `effects.ts::hasGanking`,
 *    which is the shared Ganking predicate).
 *
 * Scope (Round 32 B): all three keywords are now read end to end.
 *  - [Ganking] → effects.ts::hasKeyword / hasGanking;
 *  - [Deflect] → deflect.ts::deflectValueWithAuras (sums granted keyword
 *    instances, so 809.1.c target tax applies while Mighty);
 *  - [Shield] → shield.ts::shieldValue (814.2), which effectiveMight() adds
 *    while defending (814.1.c).
 * The recursive path (Mighty → Shield → Might) is cut by the least-fixpoint
 * guard in effects.ts::continuousGrantActive: a grant never satisfies its own
 * condition, so Fiora at 4 Might as a defender does not become Mighty.
 * Round 33 B: the historical `mighty-granted-deflect-shield-unwired` note is
 * cleared; Fiora is fully supported.
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { registerContinuousKeywordGrant } from "./effects.js";
import { mightyKeywordGrant } from "./mighty.js";

export const FIORA_VICTORIOUS_ENTITY_ID = "Fiora Victorious::Unit";

/** The keywords printed by "While I'm [Mighty], I have …". */
export const FIORA_MIGHTY_KEYWORDS = ["Deflect", "Ganking", "Shield"] as const;

/**
 * The live static-ability grant. Built ONCE so re-registration is idempotent
 * (the registry de-duplicates on entity + keywords + condition identity).
 */
const FIORA_MIGHTY_GRANT = mightyKeywordGrant(FIORA_VICTORIOUS_ENTITY_ID, FIORA_MIGHTY_KEYWORDS);

export const FioraVictorious: CardDefinition = {
  entityId: FIORA_VICTORIOUS_ENTITY_ID,
  name: "Fiora Victorious",
  cardType: "Unit",
  // 131.2: 4 Energy; no Power component in the pinned data.
  cost: { energy: 4, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  // The three keywords are passive characteristics produced by a continuous
  // static ability; the gate is the live [Mighty] predicate, and Ganking is a
  // real move-permission dependency.
  requires: ["mighty", "ganking"],
  // Round 33 B: Ganking, Deflect and Shield are all read end to end (see the
  // scope list above and tests/round33-b-mighty-close.test.ts); no gap remains.
  supportNotes: [],

  ruleBasis:
    "ogn-232-298; 'While I'm [Mighty], I have [Deflect], [Ganking], and [Shield]' — " +
    "continuous static ability evaluated on every read (801.3, 124.1); [Mighty] = " +
    "5+ effective Might (mighty.ts + 143.2.c + 435.1.d + 807.1.c + 814.1.c + 824); " +
    "[Ganking] = 810 / 144.4.c; [Deflect] = 809; [Shield] = 814; 131.2 (4 Energy), " +
    "148.2 (Unit).",
  // A Unit is not a spell: playing it runs no effect of its own. The printed
  // text is a continuous ability, handled by the registered keyword grant.
  resolve: () => {},
};

/** Register Fiora's definition and her continuous [Mighty] keyword grant. */
export function registerMightyCards(): void {
  if (!hasCardDefinition(FIORA_VICTORIOUS_ENTITY_ID)) {
    registerCard(FioraVictorious);
  }
  registerContinuousKeywordGrant(FIORA_MIGHTY_GRANT);
}

registerMightyCards();
