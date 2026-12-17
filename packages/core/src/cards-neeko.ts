/**
 * Neeko, Blending In — rad-167-167 (Radiance #167, Epic, Colorless). Unit.
 *
 * RADERRATA-20261009-04:
 *   "If Neeko is in your deck, choose up to 3 different legends in addition to your
 *    starting legend. (Different means none match names.)"
 *   "When you play me, choose one of those legends and add it to your Legend
 *    Zone while I'm on the board."
 *
 * Data: Unit, 6 Energy, 1 Power, 4 Might. The snapshot's "Colorless" power
 * domain is paid as "Universal" (rule 163.2.b: any rune pays it).
 *
 * NOTE: the runtime-brief summary said "6E/4 Might" with no Power; the rad
 *
 * IMPLEMENTED
 *  - Deck choice: validated and pooled by createGame (neeko.ts).
 *  - "When you play me": the played trigger arms `pendingNeekoLegend`
 *    (neeko.ts::armNeekoLegendChoice). The controller answers with
 *    `chooseNeekoLegend`, naming a pool member; the legend is Created in the
 *    Legend Zone with `grantedBy` = this Neeko.
 *  - "while I'm on the board": cleanup.ts::removeNeekoGrantedLegends moves the
 *    legend to Banishment once Neeko leaves the Board.
 *
 * RAD opt-in: NOT side-effect registered. The definition is listed in
 * cards-rad.ts (RAD_CARD_DEFINITIONS) and enters only via
 * registerRadCardDefinitions() (the RAD domain, carddefs.ts).
 *
 * Rule basis: rad-167-167; 383.4.a (played trigger); 174.2.b / 107.4.d.1 /
 * 107.4.d.2 (Created non-Champion legend, leaves to Banishment); 440.2.b.4.
 */
import type { CardDefinition } from "./carddefs.js";
import { NEEKO_ENTITY_ID, armNeekoLegendChoice } from "./neeko.js";

export const Neeko: CardDefinition = {
  entityId: NEEKO_ENTITY_ID,
  name: "Neeko",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Universal", powerDomains: ["Universal"] },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "RADERRATA-20261009-04; 'If Neeko is in your deck, choose up to 3 different legends in addition to " +
    "your starting legend.' / 'When you play me, choose one of those legends and add it " +
    "to your Legend Zone while I'm on the board.'; 383.4.a (played), 174.2.b / 107.4.d.1 / " +
    "107.4.d.2 (Created legend; Banishment on leave), 440.2.b.4 (Created in Legend Zone).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      snapshotSourceObject: true,
      resolve: (ctx) => {
        armNeekoLegendChoice(ctx.state, ctx.item);
      },
      ruleBasis:
        "rad-167-167 — 'When you play me, choose one of those legends and add it to your " +
        "Legend Zone while I'm on the board.' (383.4.a, 174.2.b, 107.4.d.2)",
    },
  ],
};
