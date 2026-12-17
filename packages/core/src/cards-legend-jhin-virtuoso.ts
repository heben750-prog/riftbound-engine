/**
 * JHIN-2 — Jhin - Virtuoso (unl-181-219; canonical `Jhin Virtuoso::Legend`).
 *
 *   "When you play a spell, if you spent [4 Energy] or more, you may banish it.
 *    Then, if there are four spells banished with me, put each in its trash, channel 4 runes, and draw 1."
 *
 * Rule basis (core-20261009):
 *  - 383.4.a / P1: "When you play a spell" is the `spellPlayed` event, which fires when the spell's resolution
 *    completes (420.4.a, SPELLTIMING-1). A countered spell never fires it (420.4.a.1). By then the spell has been
 *    placed in its owner's Trash (359.3.d), so "it" is a Trash card and "banish it" is a Trash → Banishment move.
 *  - 383.2.a.1: "you" = the controller (`event.playerId === source.controllerId`); "if you spent [4 Energy] or
 *    more" is part of the Condition and reads the REAL payment (`spellPlayed.energyPaid`: paidCost after reductions
 *    plus a paid Repeat's Energy). Deflect tax is Power, never Energy, so it adds nothing. 206.1: the printed cost is
 *    never used for this check.
 *  - 383.3.a / 403.1: "you may" is decided at finalization (`perform`). A declined "may" writes nothing.
 *  - 174.2.b / 384.2: a Legend's ability is evaluated from its Legend Zone (`sourceZone: "legendZone"`).
 *  - 383.2.c: "it" is the played Spell, carried to resolution as `triggerEventSourceInstanceId` (opt-in via
 *    `captureEventSource`, so no other spellPlayed consumer changes).
 *  - 428.1 / 108.6.a/b: the banish goes to the Spell's owner's Banishment; the banished ledger is the card instance
 *    field `banishedByInstanceId` (owner-authorized, V4 §4.2) — not a GameState field, so there is no transient
 *    buffer to drain (state.banishEvents is drained by the trigger pass and is NOT a ledger).
 *  - 431.2 / 431.3: "channel 4 runes" = channelRunes(4) for the controller; runes enter Ready (no "exhausted"
 *    stipulation) and fewer are channeled when the Rune Deck runs out.
 *  - 431 (draw): "draw 1" is `drawCards` (Burn Out-aware).
 *
 * Boundary rulings (JHIN-2 §a–e):
 *  a. A 5th Spell never exists: the 4th banish immediately returns all four to their owners' Trash, so the count is
 *     at most 4 at any boundary. The check is `>= 4` as a defensive form; a fresh play after the return starts at 1.
 *  b. A banished Spell that leaves Banishment before the count is checked is NOT counted: "banished with me"
 *     describes the card's present zone. The field is cleared on exit from Banishment (blind-fury play path) and on
 *     every re-entry (124.1), so a stale reference cannot be counted later.
 *  c. When Jhin leaves, its banished Spells stay in Banishment (no rule returns them), and their stale
 *     `banishedByInstanceId` can never match a different instance (124.1: a new object has a new instanceId), so a
 *     later Jhin starts at 0. Stale references are harmless and are cleared on the card's next Banishment entry.
 *  d. Counts are per Jhin instance (`banishedByInstanceId`): each player's Jhin counts only its own banishes.
 *  e. Channel 4: channelRunes is the engine's 431.3 path; no Rune Pool or Rune Board cap applies (none in the rules
 *     text), so only the Rune Deck size can reduce the number channeled.
 */
import { putInTrash } from "./trash-source.js";
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { drawCards, moveCardToZone } from "./effects.js";
import { channelRunes } from "./resources.js";
import { SPELL_PLAYED_TRIGGER_WHEN } from "./triggers.js";
import type { ChainItem, CardInstance, GameState, PlayerId } from "./types.js";

export const JHIN_VIRTUOSO_ENTITY_ID = "Jhin Virtuoso::Legend";

/** "if you spent [4 Energy] or more" — the real Energy spent (383.2.a.1). */
export const JHIN_VIRTUOSO_BANISH_ENERGY = 4;
/** "if there are four spells banished with me". */
export const JHIN_VIRTUOSO_BANISH_TARGET = 4;
/** "channel 4 runes". */
export const JHIN_VIRTUOSO_CHANNEL = 4;

/**
 * The persistent ledger: Spells in ANY Banishment whose `banishedByInstanceId` is this Jhin instance.
 * Only cards still in a Banishment zone count (boundary b).
 */
export function jhinBanishedWith(state: GameState, jhinInstanceId: string): CardInstance[] {
  const out: CardInstance[] = [];
  for (const p of state.players) {
    for (const c of p.banishment) {
      if (c.cardType === "Spell" && c.zone === "banishment" && c.banishedByInstanceId === jhinInstanceId) out.push(c);
    }
  }
  return out;
}

/** Move a banished card to its owner's Trash (Banishment → Trash; not a deck-to-trash move). */
function returnBanishedToOwnerTrash(state: GameState, card: CardInstance): void {
  const owner = state.players[card.ownerId as PlayerId];
  const index = owner.banishment.indexOf(card);
  if (index < 0) throw new Error(`Jhin - Virtuoso: ${card.instanceId} is not in its owner's banishment`);
  owner.banishment.splice(index, 1);
  delete card.banishmentVisit;
  delete card.banishmentPermission;
  delete card.banishedByInstanceId;
  card.zone = "trash";
  card.controllerId = card.ownerId;
  putInTrash(state, card);
}

export const JhinVirtuoso: CardDefinition = {
  entityId: JHIN_VIRTUOSO_ENTITY_ID,
  name: "Jhin - Virtuoso",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["triggered-ability", "draw"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-181-219; 'When you play a spell, if you spent [4 Energy] or more, you may banish it. " +
    "Then, if there are four spells banished with me, put each in its trash, channel 4 runes, and draw 1.' — " +
    "(383.4.a/P1 spellPlayed at resolution completion, 420.4.a), 420.4.a.1 (countered: no trigger), " +
    "383.2.a.1 (you; real energyPaid, 206.1), 383.3.a / 403.1 (you may), 174.2.b (Legend Zone), 383.2.c " +
    "(it = the played Spell), 428.1 / 108.6 (owner Banishment), 431.2 / 431.3 (channel 4), 431 (draw 1).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: SPELL_PLAYED_TRIGGER_WHEN,
      sourceZone: "legendZone",
      optional: true,
      captureEventSource: true,
      condition: (_state, source, event) =>
        event?.kind === "spellPlayed" &&
        event.playerId === source.controllerId &&
        (event.energyPaid ?? 0) >= JHIN_VIRTUOSO_BANISH_ENERGY,
      ruleBasis:
        "core-20261009: unl-181-219 — 'When you play a spell, if you spent [4 Energy] or more, you may banish it.' " +
        "(383.4.a/P1, 420.4.a, 383.2.a.1 energyPaid, 383.3.a / 403.1)",
      resolve: (ctx: ResolveContext) => {
        const controller = ctx.item.controllerId;
        const spellId = (ctx.item as ChainItem & { triggerEventSourceInstanceId?: string }).triggerEventSourceInstanceId;
        // "it" = the played Spell, now in its owner's Trash (359.3.d). Absent → nothing to banish (no write).
        let spell: CardInstance | undefined;
        if (spellId !== undefined) {
          for (const p of ctx.state.players) {
            const found = p.trash.find((c) => c.instanceId === spellId && c.cardType === "Spell");
            if (found !== undefined) {
              spell = found;
              break;
            }
          }
        }
        if (spell === undefined) {
          ctx.log("Jhin - Virtuoso: the played Spell is no longer in a Trash — nothing banished (no ledger write)");
          return;
        }
        // "you may banish it" was performed (the decline never reaches resolve). 428.1: banish from Trash.
        moveCardToZone(ctx.state, spell, "banishment", { banishSource: JHIN_VIRTUOSO_ENTITY_ID });
        spell.banishedByInstanceId = ctx.item.instanceId;
        ctx.log(`Jhin - Virtuoso: banished ${spell.instanceId} with me (ledger write)`);

        // "Then, if there are four spells banished with me" — the ledger counts only cards still banished (boundary b).
        const banished = jhinBanishedWith(ctx.state, ctx.item.instanceId);
        if (banished.length < JHIN_VIRTUOSO_BANISH_TARGET) {
          ctx.log(`Jhin - Virtuoso: ${banished.length} spell(s) banished with me — no return yet`);
          return;
        }
        for (const c of banished) returnBanishedToOwnerTrash(ctx.state, c);
        const channeled = channelRunes(ctx.state, controller, JHIN_VIRTUOSO_CHANNEL);
        drawCards(ctx.state, controller, 1, ctx.rng);
        ctx.log(
          `Jhin - Virtuoso: four spells banished with me — each put in its owner's trash, channeled ${channeled.length} rune(s), drew 1`,
        );
      },
    },
  ],
};

let registered = false;

export function registerLegendJhinVirtuoso(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(JhinVirtuoso.entityId)) registerCard(JhinVirtuoso);
}

registerLegendJhinVirtuoso();
