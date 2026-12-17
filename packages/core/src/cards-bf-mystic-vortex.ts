import { hasCardDefinition, registerBattlefieldCard } from "./carddefs.js";

export function registerMysticVortex(): void {
  const entityId = "Mystic Vortex::Battlefield";
  if (hasCardDefinition(entityId)) return;
  registerBattlefieldCard({
    entityId, name: "Mystic Vortex", cardType: "Battlefield",
    cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" }, targets: [],
    requires: ["cost-modification"], supportNotes: [], showdownReactionPlaySurcharge: 1,
    ruleBasis: "ven-160-166, core-20261009 356.4.b. During showdowns here, cards with [Reaction] cost one more Power of any domain to play.",
    resolve: () => {},
  });
}
