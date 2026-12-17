import { registerActivatedAbilities } from "./activated.js";
import { registerCard, type ResolveContext } from "./carddefs.js";
import { playToken } from "./actions.js";
import { AzirEmperorOfTheSands, azirSandSoldierAbility } from "./cards-azir-emperor.js";
import { LeBlancDeceiver, leBlancScoreAbility } from "./cards-r85-leblanc-reflection.js";
import { applyCopyCharacteristics } from "./copy.js";
import { findUnit, UnsupportedRule } from "./effects.js";
import { AZIR_OVERNUMBERED, LEBLANC_SIGNATURE } from "./legend-printing-ids.js";
import { battlefieldSourceInstanceId, createReflexiveTrigger } from "./triggers.js";
import { RekSaiVoidBurrowerMetal } from "./cards-reksai-void-burrower.js";

registerCard(RekSaiVoidBurrowerMetal);

registerCard({
  ...AzirEmperorOfTheSands,
  entityId: AZIR_OVERNUMBERED,
  legendGrantsWeaponmasterOnPlayTo: "Sand Soldier::Unit",
  ruleBasis: "sfd-247-221 (821.1.c): Sand Soldiers you play have [Weaponmaster]. [1], [Exhaust]: Play a 2 Might Sand Soldier unit token to your base. Use only if you've played an Equipment this turn.",
});
registerActivatedAbilities(AZIR_OVERNUMBERED, [azirSandSoldierAbility()]);

const signatureText = "unl-235*-219 (388-389): When you conquer or hold, you may discard 1 and exhaust me to play a ready Reflection unit token there. Then do this: It becomes a copy of another unit there. Give it [Temporary].";
const copyAbilityIndex = 2;

function playReflectionThere(ctx: ResolveContext): void {
  const battlefield = ctx.item.triggerEventBattlefieldIndex;
  if (battlefield === undefined) throw new UnsupportedRule("473.2", "Missing scored battlefield for Reflection");
  const token = playToken(ctx.state, { specId: "Reflection::base", ready: true, location: battlefield, controllerId: ctx.item.controllerId });
  if (!token) return;
  createReflexiveTrigger(ctx, copyAbilityIndex, [token.instanceId, battlefieldSourceInstanceId(battlefield)]);
}

registerCard({
  ...LeBlancDeceiver,
  entityId: LEBLANC_SIGNATURE,
  cardType: "Legend",
  ruleBasis: signatureText,
  triggeredAbilities: [
    leBlancScoreAbility("conquered", playReflectionThere, signatureText),
    leBlancScoreAbility("held", playReflectionThere, signatureText),
    {
      when: "reflexive",
      ruleBasis: signatureText,
      targets: [{
        description: "another unit at the scored battlefield", countMin: 1, countMax: 1, cardTypes: ["Unit"],
        isValid: (state, id, _chosen, _player, referents) => {
          const unit = findUnit(state, id);
          return unit?.zone === "battlefield" && !unit.hidden && unit.battlefieldIndex !== undefined &&
            id !== referents?.[0] && battlefieldSourceInstanceId(unit.battlefieldIndex) === referents?.[1];
        },
      }],
      resolvesIndependentInstructionsOnMistarget: true,
      resolve: ({ state, item }) => {
        const token = findUnit(state, item.reflexiveReferents![0]!);
        if (!token || (token.zone !== "battlefield" && token.zone !== "base")) return;
        const source = findUnit(state, item.targetInstanceIds[0]!);
        if (source) {
          applyCopyCharacteristics(state, token, { instanceId: source.instanceId }, "permanent");
        }
        const keywords = (token.keywords ??= []);
        if (!keywords.includes("Temporary")) keywords.push("Temporary");
      },
    },
  ],
});
