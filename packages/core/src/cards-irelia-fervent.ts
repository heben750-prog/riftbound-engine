/**
 * Irelia - Fervent — sfd-057-221 (Unit, Calm, Might 4, Epic). Canonical `Irelia Fervent::Unit`.
 *
 *   "[Deflect] (Opponents must pay :rb_rune_rainbow: to choose me with a spell or ability.)
 *    When you choose or ready me, give me +1 :rb_might: this turn."
 *
 * - [Deflect] is the printed keyword (809.1): it is carried on the card data, not re-declared here.
 * - "When you choose me" — "choose" is the defined term of 355.7: a card that Chooses a Game Object makes it
 *   Targeted. The reading is therefore the same "choose" the Deflect text names ("to choose me with a spell
 *   or ability"): a Board Unit put on the Chain as the target of a spell or ability controlled by Irelia's
 *   controller (355.5 / 355.8). A Pick (355.7, not Targeted) is NOT a choice and does not fire this. The
 *   event is `triggers.ts::emitChosenEvents` → shape `chosen` (source-SELF, playerId = the choosing player,
 *   which must be Irelia's controller, "you").
 * - "When ... ready me" — 415.3: the exhausted→ready transition, shape `becameReady` (source-SELF, R87
 *   `markReady`); covers natural and effect readying alike (one ready exit, 383.1.b).
 * - Effect (both triggers): +1 Might this turn (143.2.c / 317.2.c) on herself, `modifyMight` untilEndOfTurn —
 *   the same shape as Fretful Feline (cards-completion-r4.ts). Each separate trigger adds its own +1.
 *
 * RAD-only registration (`registerRadCardDefinitions`), like the other RAD opt-in cards.
 */
import type { CardDefinition, TriggeredAbilityDefinition } from "./carddefs.js";
import { getCardDefinition, registerRadCard } from "./carddefs.js";
import { implicitTarget } from "./card-effects-spec.js";
import { CHOSEN_TRIGGER_WHEN } from "./triggers.js";
import { BECAME_READY_WHEN } from "./became-ready-stunned.js";

export const IRELIA_FERVENT_ENTITY_ID = "Irelia Fervent::Unit";

const PLUS_ONE_MIGHT_THIS_TURN = (ruleBasis: string): TriggeredAbilityDefinition =>
  ({
    when: undefined as unknown as TriggeredAbilityDefinition["when"],
    ruleBasis,
    effects: [
      {
        op: "modifyMight",
        target: implicitTarget("self", "Irelia - Fervent: itself"),
        amount: 1,
        duration: "untilEndOfTurn",
      },
    ],
  }) as TriggeredAbilityDefinition;

export const IreliaFervent: CardDefinition = {
  entityId: IRELIA_FERVENT_ENTITY_ID,
  name: "Irelia, Fervent",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "sfd-057-221 / ven-174-166 (canonical Irelia Fervent::Unit); [Deflect] (809.1 printed keyword); " +
    "'When you choose or ready me, give me +1 [M] this turn.' — 355.7 (choose = Targeted), 355.5 / 355.8 (choice " +
    "made when put on the Chain), 415.3 (ready, becameReady), 143.2.c / 317.2.c (this-turn Might)",
  resolve: () => {},
  triggeredAbilities: [
    {
      ...PLUS_ONE_MIGHT_THIS_TURN(
        "sfd-057-221 — 'When you choose me, give me +1 [M] this turn.' (355.7 Targeted, 355.5, 143.2.c / 317.2.c)",
      ),
      when: CHOSEN_TRIGGER_WHEN,
    },
    {
      ...PLUS_ONE_MIGHT_THIS_TURN(
        "sfd-057-221 — 'When you ready me, give me +1 [M] this turn.' (415.3, 383.1.b, 143.2.c / 317.2.c)",
      ),
      when: BECAME_READY_WHEN as TriggeredAbilityDefinition["when"],
    },
  ],
};

/**
 * RAD opt-in registration (idempotent). Called from `registerRadCardDefinitions()` only.
 */
export function registerIreliaFerventRad(): void {
  if (getCardDefinition(IRELIA_FERVENT_ENTITY_ID) === undefined) {
    registerRadCard(IreliaFervent);
  }
}
