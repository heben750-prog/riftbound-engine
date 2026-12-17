import { registerCardIfNeeded } from "./carddefs.js";

export function registerTargetPriceCards(): void {
  registerCardIfNeeded("global", {
    entityId: "Irelia Graceful::Unit", name: "Irelia, Graceful", cardType: "Unit",
    cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" }, targets: [],
    friendlySpellTargetDiscount: "chooseSelf", requires: ["targeting", "cost-modification"],
    ruleBasis: "sfd-141-221 / 355, 356 — Your spells that choose me cost 1 Energy or 1 Power less.",
    resolve: () => {},
  });
  registerCardIfNeeded("battlefield", {
    entityId: "Sandswept Tomb::Battlefield", name: "Sandswept Tomb", cardType: "Battlefield",
    cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" }, targets: [],
    friendlySpellTargetDiscount: "chooseUnitHere", requires: ["targeting", "cost-modification"],
    ruleBasis: "ven-164-166 / 355, 356 — Each spell that chooses one or more friendly units here costs 1 Power less.",
    resolve: () => {},
  });
}
