/**
 * Round 21 Stream E — [Shield] representative card.
 *
 * Stalwart Poro — ogn-052-298 / opp-052-298. Unit (Calm, Common / Promo).
 * Printed text: "[Shield] (+1 [M] while I'm a defender.)"
 * Stats (pinned card snapshot): 2 Energy, 0 Power, 2 Might, Calm.
 *
 * The keyword itself is the shared mechanism in shield.ts; effects.ts::
 * effectiveMight adds the Shield Value ONLY while the Unit is a defender
 * (814.1.c/814.1.d). This definition only registers the printed play cost
 * (2 Energy, no Power) and the entityId that shield.ts recognises. It has no
 * resolve behaviour and no triggered abilities.
 *
 * `supportNotes` is empty because the whole printed text — the Shield
 * keyword and its defender-only +1 Might — is implemented on the real
 * attacker/defender combat path. This says nothing about the other 25 Shield
 * entities: they are NOT registered by this module.
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { findUnit, grantShield } from "./effects.js";
import { isUnitInstance } from "./unit-type.js";

export const StalwartPoro: CardDefinition = {
  entityId: "Stalwart Poro::Unit",
  name: "Stalwart Poro",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  // [Shield] is a passive keyword implemented globally (shield.ts +
  // effects.ts::effectiveMight), exactly like [Tank]/[Deflect]/[Assault]: it
  // is not a `requires` mechanic tag and creates no TemporaryModifier.
  requires: [],
  supportNotes: [],
  ruleBasis:
    "ogn-052-298 / opp-052-298; [Shield] = 814.1/814.1.b.3 (omitted X is 1) / " +
    "814.1.c ('while I am a defender, I have +X [M]') / 814.1.d/814.1.d.1 " +
    "(Defender designation from combat, lasts only while maintained); " +
    "131.2 (2 Energy), 148.2 (Unit), 143.2.c/467.2 (Might in the Combat " +
    "Damage Step).",
  resolve: () => {},
};

/**
 * Round 24 Stream D — the first real consumer of granted Shield.
 *
 *   Chakram Dancer — unl-071-219 (Unleashed #071, Uncommon, Mind). Unit.
 *   Printed text: "[Ambush] (You may play me as a [Reaction] to a battlefield
 *   where you have units.) When you play me, give your other units here
 *   [Shield] this turn."
 *
 * Data (pinned snapshot): 3 Energy, no Power, 3 Might, Mind. The whole printed
 * text is implemented: Ambush is the existing shared play permission, and the
 * play trigger grants Shield 1 (814.1.b.2/814.1.b.3) with the existing
 * `grantShield` primitive. It targets ONLY other friendly Units at the same
 * Battlefield, never the source, and the modifier expires in the end-of-turn
 * cleanup (317.2.c). This card is the consumer that makes granted Shield a
 * real engine path rather than an unused API.
 */
export const ChakramDancer: CardDefinition = {
  entityId: "Chakram Dancer::Unit",
  name: "Chakram Dancer",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  // [Shield] itself is a passive keyword (no `requires` tag, same as Stalwart
  // Poro). The GRANT is a TemporaryModifier that expires this turn.
  requires: ["triggered-ability", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "unl-071-219; [Ambush]/811.1.c (existing play permission), 383.4.a/" +
    "383.4.a.2 (When you play me), 814.1.b.2/814.1.b.3 (omitted Shield X = 1), " +
    "814.1.c/814.1.d (defender-only Might), 814.2 (multiple sources sum), " +
    "317.2.c (this turn ends), 355.9.b (other units, excluding source).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "unl-071-219 — 'When you play me, give your other units here [Shield] " +
        "this turn.' (rules 383.4.a/383.4.a.2, 814.1.b.2/814.1.b.3, 814.2, 317.2.c)",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const source = findUnit(state, item.instanceId);
        if (!source || source.hidden || !isUnitInstance(source)) {
          ctx.log("Chakram Dancer: source is not a Unit on the Board — no Shield granted");
          return;
        }
        if (source.zone !== "battlefield" || source.battlefieldIndex === undefined) {
          ctx.log("Chakram Dancer: source is not at a Battlefield — no Shield granted");
          return;
        }
        const bf = state.battlefields[source.battlefieldIndex];
        if (!bf) return;
        // 355.9.b: "other units here" excludes the source itself; 814.1.a:
        // only Units. A facedown card is not a Unit (355.9.a.3).
        const targets = bf.units.filter((unit) =>
          unit.instanceId !== source.instanceId &&
          unit.controllerId === source.controllerId &&
          isUnitInstance(unit) &&
          !unit.hidden,
        );
        for (const unit of targets) {
          grantShield(
            state,
            unit.instanceId,
            1,
            "untilEndOfTurn",
            "Chakram Dancer::Unit",
            source.instanceId,
          );
          ctx.log(`Chakram Dancer: granted Shield 1 to ${unit.instanceId} this turn`);
        }
      },
    },
  ],
};

export function registerShieldCards(): void {
  if (!hasCardDefinition(StalwartPoro.entityId)) {
    registerCard(StalwartPoro);
  }
  if (!hasCardDefinition(ChakramDancer.entityId)) {
    registerCard(ChakramDancer);
  }
}

registerShieldCards();
