import { isDeepStrictEqual } from "node:util";
import { getCardDefinition, registerBattlefieldCard, registerCard, registerRadCard, registryView, type CardDefinition, type PrintedRegistration, type ResolveContext } from "./carddefs.js";
import { UnsupportedCard } from "./effects.js";
import { LEGACY_ENTITY_ID_MAPPINGS } from "./legacy-entity-ids.js";
import { subtitleRegistrations } from "./subtitle-registrations.js";
import { printedRegistrations } from "./p0a-registration.generated.js";

function rejectUnimplemented({ item }: ResolveContext): never {
  throw new UnsupportedCard(item.entityId, "NOT_IMPLEMENTED");
}

function definitionFor(printed: PrintedRegistration): CardDefinition {
  const { entityId, name, domains, energy, power } = printed;
  return {
    entityId, name, cardType: printed.type,
    ...(printed.type === "Unit" && /(?:^|\n)I must be assigned combat damage last\./.test(printed.rulesText) && {
      mustBeAssignedCombatDamageLast: true,
    }),
    cost: { energy: energy ?? 0, powerAmount: power ?? 0, powerDomain: domains[0]!, ...(domains.length > 1 && { powerDomains: [...domains] }) },
    targets: [], requires: [], supportNotes: ["NOT_IMPLEMENTED"],
    registrationOnly: { status: "NOT_IMPLEMENTED", implemented: false, publicActionVerified: false, hasHandler: false, printed: structuredClone(printed) },
    rulesRevisionId: "core-20261009", ruleBasis: `core-20261009 · ${printed.printingIdForText}: ${printed.rulesText}`,
    resolve: rejectUnimplemented,
  };
}

const registrations = [...printedRegistrations, ...subtitleRegistrations];

export function registerP0a(profile: PrintedRegistration["profile"]): number {
  const pending: (() => void)[] = [];
  const scopes = ["global", "rad", "battlefield", "rune"] as const;
  const existing = new Map(scopes.flatMap(scope =>
    registryView(scope).map(def => {
      const legacy = LEGACY_ENTITY_ID_MAPPINGS[def.entityId];
      return [legacy && legacy.kind !== "pending-migration" ? legacy.target : def.entityId, { scope, def }] as const;
    })));
  for (const row of registrations.filter(row => row.profile === profile)) {
    const scope = row.type === "Battlefield" ? "battlefield" : profile === "rad" ? "rad" : "global";
    const definition = definitionFor(row);
    const prior = existing.get(row.entityId);
    if (prior?.scope === scope && prior.def.entityId === row.entityId &&
        prior.def.cardType === row.type && !prior.def.registrationOnly) continue;
    if (prior || getCardDefinition(row.entityId)) {
      if (prior?.scope !== scope || !isDeepStrictEqual(prior.def, definition)) {
        throw new Error(`Conflicting P0-A registration: ${row.entityId}`);
      }
    } else {
      const write = scope === "battlefield" ? registerBattlefieldCard : scope === "rad" ? registerRadCard : registerCard;
      pending.push(() => write(definition));
    }
  }
  for (const write of pending) write();
  return pending.length;
}
