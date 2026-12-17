/**
 * B3c — trigger Unit batch (5 cards, one batch).
 *
 * Requested scope (5 cards). THREE are implementable on EXISTING primitives —
 * a choice-free triggered ability whose Condition/Effect reuse buff / trash-to-
 * hand / token-create / excess primitives. The other TWO need a trigger timing
 * the engine does not have, so they are BLOCKED (see the report — never faked):
 *
 *   - Mask Mother — "When you discard me, you may pay [1] to give a friendly
 *     unit +2 [S] this turn." → a SOURCE-SELF discard trigger active from the
 *     TRASH (rule 385 "abilities active from a non-Board zone"). The trigger
 *     engine only walks BOARD sources (384.2); discard.ts explicitly notes
 *     "When I am discarded" is not registered. The `discarding` event models
 *     "when YOU discard" from a still-on-Board source, not "when I am
 *     discarded" from Trash. Not expressible without a new trash-active window.
 *   - Ravenbloom Prefect — "When an opponent plays a gear, you may banish me
 *     to banish it." → a SOURCE-OTHER "gear played" timing. The engine emits
 *     `played` (source-self) and `unitPlayed` (units only); there is no
 *     "opponent played a Gear" event. Also "you may banish me TO banish it" is
 *     an optional trigger whose COST is self-banish and whose Effect banishes
 *     the event subject — a cost-within-instruction shape the trigger frame
 *     does not carry for a source-other banish. Not expressible.
 *
 * Implemented here (global registry, like every other cards-*.ts batch):
 *
 *   - Cithria of Cloudfield (ogn-139-298) — "When you play another unit, buff
 *     me." Condition = `unitPlayed` event with "another" exclusion (355.9.b);
 *     Effect = buffs.ts::buffUnit (self, +1 Might [Buff], 823.1.b, no stacking).
 *   - Starhound (unl-167-219) — "When you play me, return a Bird, Cat, Dog, or
 *     Poro from your trash to your hand." Condition = `played`; the single
 *     choice is a trash target filtered by the Bird/Cat/Dog/Poro Tags; Effect =
 *     effects.ts::moveCardToZone(card, "hand") (owner routing 107.6.f/056.2).
 *   - Yeti Brawler (unl-018-219) — "When I conquer, if you assigned 3 or more
 *     excess damage, play two Gold gear tokens exhausted." Condition =
 *     `conquered` + excessDamageAssignedAtLeast(3) (467.2.c.4); Effect =
 *     tokens.ts::createGearToken("Gold::Gear") x2 (exhausted entry 187.5).
 *
 * No GameState field is added. Every effect is a READ / primitive reuse.
 */
import type {
  CardDefinition,
  ResolveContext,
  TriggerTargetSpec,
} from "./carddefs.js";
import {
  excessDamageAssignedAtLeast,
  getCardDefinition,
  registerCard,
} from "./carddefs.js";
import { buffUnit } from "./buffs.js";
import { findUnit, moveCardToZone } from "./effects.js";
import { cardTagsOf } from "./cost-modification.js";
import { playGearToken } from "./actions.js";
import { UNIT_PLAYED_TRIGGER_WHEN } from "./triggers.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

export const CITHRIA_OF_CLOUDFIELD_ENTITY_ID = "Cithria of Cloudfield::Unit";
export const STARHOUND_ENTITY_ID = "Starhound::Unit";
export const YETI_BRAWLER_ENTITY_ID = "Yeti Brawler::Unit";

// ─── Cithria of Cloudfield ──────────────────────────────────

/**
 * Cithria of Cloudfield — ogn-139-298 (Origins #139, Uncommon, Body). Unit.
 * Printed: 2 Energy, no Power, Might 1.
 * "When you play another unit, buff me. (If I don't have a buff, I get a +1
 * [S] buff.)"
 *
 * 383.4.a / 383.4.a.2: "When you play another unit" is the `unitPlayed` event
 * (actions.ts emits one per placed Unit). triggers.ts already requires the
 * event's player to be this source's controller ("you"); the "another" half
 * (355.9.b) is the ability's own condition — the event must describe a
 * DIFFERENT instance. The reminder is the [Buff] resource (823.1.b): +1 Might
 * while on Board, never stacking — the same primitive Poro Herder uses.
 */
export const CithriaOfCloudfield: CardDefinition = {
  entityId: CITHRIA_OF_CLOUDFIELD_ENTITY_ID,
  name: "Cithria of Cloudfield",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "buff"],
  supportNotes: [],
  ruleBasis:
    "ogn-139-298; 'When you play another unit, buff me. (If I don't have a " +
    "buff, I get a +1 [S] buff.)' — rules 383.4.a/383.4.a.2 (unitPlayed), " +
    "355.9.b ('another' excludes the source), 143.2.c/823.1.b (buff me = +1 " +
    "Might buff, no stacking).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_PLAYED_TRIGGER_WHEN,
      condition: (_state, source, event) =>
        event?.kind === "unitPlayed" && event.instanceId !== source.instanceId,
      ruleBasis:
        "383.4.a / 355.9.b / 143.2.c / 823.1.b — 'When you play another unit, " +
        "buff me.'",
      resolve: (ctx) => buffSelf(ctx, "Cithria of Cloudfield"),
    },
  ],
};

/** 823.1.b — "buff me": +1 Might buff on the source, no stacking (383.2.c.2). */
function buffSelf(ctx: ResolveContext, label: string): void {
  const { state, item } = ctx;
  // 383.2.c.2: only buff if the source is still a Board Unit.
  const self = findUnit(state, item.instanceId);
  if (self !== undefined && isUnitInstance(self) &&
      (self.zone === "base" || self.zone === "battlefield")) {
    const buffed = buffUnit(state, self.instanceId, appliedByItem(item));
    ctx.log(
      buffed
        ? `${label}: played another unit — buffed itself (+1 Might)`
        : `${label}: already had a buff (no stacking, 823.1.b)`,
    );
  } else {
    ctx.log(`${label}: source is no longer a Board Unit — nothing to buff`);
  }
}

// ─── Starhound ──────────────────────────────────────────────

/** The printed subtype pool: Bird / Cat / Dog / Poro (unit Tags). */
const BIRD_CAT_DOG_PORO: ReadonlySet<string> = new Set(["Bird", "Cat", "Dog", "Poro"]);

/**
 * 108.2 / 355.9.a.1: a Bird/Cat/Dog/Poro card in the trigger controller's own
 * Trash. The pool is narrowed by Tag (cardTagsOf, printed + instance tags), not
 * by card type — Bird/Cat/Dog/Poro are all Unit subtypes, but the printed
 * restriction is the Tag, so the predicate checks it verbatim.
 */
function birdCatDogPoroInTrash(
  state: GameState,
  instanceId: string,
  controllerId: PlayerId,
): CardInstance | undefined {
  const card = state.players[controllerId].trash.find(
    (c) => c.instanceId === instanceId,
  );
  if (card === undefined) return undefined;
  const tags = cardTagsOf(card);
  for (const tag of tags) {
    if (BIRD_CAT_DOG_PORO.has(tag)) return card;
  }
  return undefined;
}

/** 355.9: "a Bird, Cat, Dog, or Poro from your trash" — single trash target. */
const birdCatDogPoroFromTrash: TriggerTargetSpec = {
  description: "a Bird, Cat, Dog, or Poro from your trash",
  countMin: 1,
  countMax: 1,
  sourceZones: ["trash"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) =>
    birdCatDogPoroInTrash(state, instanceId, controllerId) !== undefined,
};

/**
 * Starhound — unl-167-219 (Unleashed #167, Uncommon, Order). Unit.
 * Printed: 5 Energy, 1 Order Power, Might 6.
 * "When you play me, return a Bird, Cat, Dog, or Poro from your trash to your
 * hand."
 *
 * 383.4.a/383.4.a.2: "When you play me" is the `played` Play Effect. 403.2: the
 * controller chooses one qualifying card from their Trash at finalization; 403.4:
 * no legal choice removes the Pending ability. 359.3.e.5: if the chosen card has
 * left the Trash by resolution, the return instruction is ignored. 107.6.f/056.2:
 * the card returns to its OWNER's hand.
 */
export const Starhound: CardDefinition = {
  entityId: STARHOUND_ENTITY_ID,
  name: "Starhound",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "targeting", "return-to-hand"],
  supportNotes: [],
  ruleBasis:
    "unl-167-219; 'When you play me, return a Bird, Cat, Dog, or Poro from " +
    "your trash to your hand.' — rules 383.4.a/383.4.a.2 (played), 403.2/403.4 " +
    "(target from the trash), 355.9.a.1/355.10.a/108.2 (a card in the " +
    "controller's trash), 359.3.e.5 (re-check at resolution), 107.6.f/056.2 " +
    "(owner routing), 124 (new object).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [birdCatDogPoroFromTrash],
      ruleBasis:
        "383.4.a / 403.2 / 108.2 / 107.6.f — 'When you play me, return a Bird, " +
        "Cat, Dog, or Poro from your trash to your hand.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        const card =
          targetId === undefined
            ? undefined
            : birdCatDogPoroInTrash(state, targetId, item.controllerId);
        if (card === undefined) {
          ctx.log(
            "Starhound: chosen card is no longer a Bird/Cat/Dog/Poro in the trash — instructions ignored (359.3.e.5)",
          );
          return;
        }
        moveCardToZone(state, card, "hand");
        ctx.log(
          `Starhound: returned ${card.instanceId} from trash to its owner's hand (107.6.f)`,
        );
      },
    },
  ],
};

// ─── Yeti Brawler ───────────────────────────────────────────

/**
 * Yeti Brawler — unl-018-219 (Unleashed #018, Uncommon, Fury). Unit.
 * Printed: 6 Energy, no Power, Might 6.
 * "When I conquer, if you assigned 3 or more excess damage, play two Gold gear
 * tokens exhausted."
 *
 * 471.1/473.2.a/383.4.c: "When I conquer" is the Conquer Score event. 467.2.c.4
 * / 383.2.a.1: the "if you assigned 3 or more excess damage" clause is part of
 * the Trigger CONDITION (excessDamageAssignedAtLeast(3)), reading the assigned-
 * excess snapshot carried on the Score event — never recomputed. The effect
 * creates TWO Gold Gear tokens (187.5) through tokens.ts::createGearToken, which
 * places each in the controller's Base (440.2), owner = creating player (440.4),
 * entering exhausted (187.5).
 */
export const YetiBrawler: CardDefinition = {
  entityId: YETI_BRAWLER_ENTITY_ID,
  name: "Yeti Brawler",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "unl-018-219; 'When I conquer, if you assigned 3 or more excess damage, " +
    "play two Gold gear tokens exhausted.' — rules 471.1/473.2.a/383.4.c " +
    "(Conquer Score event), 467.2.c.4/383.2.a.1 (assigned excess >= 3 is part " +
    "of the Condition), 440.1/440.2 (creating tokens in the named zone), 440.4 " +
    "(owner = creating player), 187.5 (Gold Gear token, exhausted entry).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      condition: excessDamageAssignedAtLeast(3),
      ruleBasis:
        "471.1 / 473.2.a / 467.2.c.4 / 440.1 / 440.2 / 187.5 — 'When I conquer, " +
        "if you assigned 3 or more excess damage, play two Gold gear tokens " +
        "exhausted.'",
      resolve: (ctx) => {
        for (let i = 0; i < 2; i++) {
          const token = playGearToken(ctx.state, {
            tokenEntityId: "Gold::Gear",
            controllerId: ctx.item.controllerId,
            location: "base",
          });
          ctx.log(
            `Yeti Brawler: conquer — assigned >= 3 excess damage; created Gold ` +
              `gear token ${token.instanceId} in controller ${token.controllerId}'s ` +
              `Base (440.2, exhausted 187.5)`,
          );
        }
      },
    },
  ],
};

/**
 * Register the B3c trigger Units (idempotent; module side effect, like every
 * other cards-*.ts batch). These are playable Units, so they enter the GLOBAL
 * registry (`registerCard`) and `allCardDefinitions()` grows by 3.
 */
export function registerB3cTriggerUnits(): void {
  if (getCardDefinition(CITHRIA_OF_CLOUDFIELD_ENTITY_ID) === undefined) {
    registerCard(CithriaOfCloudfield);
  }
  if (getCardDefinition(STARHOUND_ENTITY_ID) === undefined) {
    registerCard(Starhound);
  }
  if (getCardDefinition(YETI_BRAWLER_ENTITY_ID) === undefined) {
    registerCard(YetiBrawler);
  }
}

registerB3cTriggerUnits();
