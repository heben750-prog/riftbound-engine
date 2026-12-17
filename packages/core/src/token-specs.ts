/**
 * Declarative definition of one Unit token variety.
 *
 * The values mirror the token entities in the pinned card snapshot
 * Buff tokens), and the printed token stats otherwise: type Unit, supertype
 * Token, Colorless, no cost, no Power. Tokens are not card definitions; this
 * spec is the only source of truth used by `createUnitToken`.
 */
interface TokenFace {
  readonly name: string;
  readonly printingIds: readonly string[];
  readonly aliases: readonly string[];
  readonly abilityText: string;
  readonly supertype: "Token";
  readonly deckLegality: "NOT_DECK_LEGAL";
}

function tokenFace(name: string, printingIds: string[], abilityText = "", aliases: string[] = []): TokenFace {
  return { name, printingIds, aliases, abilityText, supertype: "Token", deckLegality: "NOT_DECK_LEGAL" };
}

export interface UnitTokenSpec extends TokenFace {
  /**
   * Token entity ID: `${cleanName}::Unit` for a snapshot token entity, or the
   * printed token name (e.g. "Sand Soldier::Unit") when the snapshot has no
   * separate entity for it.
   */
  readonly entityId: string;
  readonly cardType: "Unit";
  /** Printed Might (185.2.b). Token Units have no Power. */ // RULE-DELETED-IN-1.5: 待语义复核
  readonly might: number;
  /** Printed domains; every token variety is Colorless (tokens have no Domain). */
  readonly domains: readonly string[];
  /** Printed keywords. [Temporary] is a marker only in this round (816). */
  readonly keywords: readonly string[];
  /**
   * Evidence trail: the printed creating card(s) and/or the rule that fixes
   * this variety's Might/keywords. Keeps every number auditable — a caller
   * must never infer stats that are not written here.
   */
  readonly ruleBasis: string;
}

/**
 * The Unit token varieties this mechanism can create.
 *
 * Keyed by token entity ID so callers pass the same identity the card data
 * uses. Extending this table is the only change needed to support another
 * token variety; no engine branch is card-specific.
 */
export const TOKEN_SPECS: Readonly<Record<string, UnitTokenSpec>> = Object.freeze({
  // "When you play me, play a 1 Might Recruit unit token ..." — 1/0 Colorless.
  "Recruit 271 Buff::Unit": {
    ...tokenFace("Recruit", ["ogn-271-298", "ven-t04", "RAD·T07·SC"], "", ["Recruit", "Recruit::Unit"]),
    entityId: "Recruit 271 Buff::Unit",
    cardType: "Unit",
    might: 1,
    domains: ["Colorless"],
    keywords: [],
    ruleBasis:
      "ogn-271-298 snapshot token entity: Unit/Token, might 1, domain " +
      "[\"Colorless\"], no text; rules 187.1 (1 [M] Recruit, Recruit tag).",
  },
  // The snapshot prints three separate Recruit token entities (271/272/273),
  // all 1 Might and identical rules text. They are distinct ENTITIES, so each
  // needs its own spec entry even though the characteristics match.
  "Recruit 272 Buff::Unit": {
    ...tokenFace("Recruit", ["ogn-272-298"]),
    entityId: "Recruit 272 Buff::Unit",
    cardType: "Unit",
    might: 1,
    domains: ["Colorless"],
    keywords: [],
    ruleBasis:
      "ogn-272-298 snapshot token entity: Unit/Token, might 1, domain " +
      "[\"Colorless\"], no text; rules 187.1 (1 [M] Recruit, Recruit tag).",
  },
  "Recruit 273 Buff::Unit": {
    ...tokenFace("Recruit", ["ogn-273-298"]),
    entityId: "Recruit 273 Buff::Unit",
    cardType: "Unit",
    might: 1,
    domains: ["Colorless"],
    keywords: [],
    ruleBasis:
      "ogn-273-298 snapshot token entity: Unit/Token, might 1, domain " +
      "[\"Colorless\"], no text; rules 187.1 (1 [M] Recruit, Recruit tag).",
  },
  // "Play a ready 3 Might Sprite unit token with [Temporary]." — 3/0 Colorless.
  "Sprite 274 Buff::Unit": {
    ...tokenFace("Sprite", ["ogn-274-298", "unl-t07"], "", ["Sprite", "Sprite::Unit"]),
    entityId: "Sprite 274 Buff::Unit",
    cardType: "Unit",
    might: 3,
    domains: ["Colorless"],
    keywords: ["Temporary"],
    ruleBasis:
      "ogn-274-298 snapshot token entity: Unit/Token, might 3, domain " +
      "[\"Colorless\"], [Temporary]; rules 187.2 (3 [M] Sprite, Fae tag, " +
      "Temporary keyword).",
  },
  // "Play a 2 Might Sand Soldier unit token." — Deserts Call (sfd-031-221).
  // The pinned snapshot has no separate token entity for this variety, so the
  // printed token name is the identity (2/0 Colorless).
  "Sand Soldier::Unit": {
    ...tokenFace("Sand Soldier", ["SFD·T02"]),
    entityId: "Sand Soldier::Unit",
    cardType: "Unit",
    might: 2,
    domains: ["Colorless"],
    keywords: [],
    ruleBasis:
      "sfd-031-221 printed text ('Play a 2 Might Sand Soldier unit token'); " +
      "rules 187.3 (2 [M] Sand Soldier, Shurima tag); 185.3.b (no domain).",
  },
  // "Play a 1 Might Bird unit token with [Deflect] here." — Frisky Hunter
  // (unl-033-219); also Flurry of Feathers (unl-044-219), Walking Roost
  // (unl-130-219), Carrion Dredger (unl-153-219), Ultrasoft Poro
  // (unl-160-219), Trapping Grounds (unl-217-219), Gutter Palace
  // (unl-088-219). Rules 187.7 fixes the characteristics.
  "Bird::Unit": {
    ...tokenFace("Bird", ["unl-t02", "RAD·T01·SC"]),
    entityId: "Bird::Unit",
    cardType: "Unit",
    might: 1,
    domains: ["Colorless"],
    keywords: ["Deflect"],
    ruleBasis:
      "unl-033-219 et al. ('1 Might Bird unit token with [Deflect]'); " +
      "rules 187.7 (1 [M] Bird, Bird tag, Deflect keyword), 809 (Deflect).",
  },
  // "Play a 3 Might Mech unit token to your base." — Production Surge
  // (sfd-076-221); also Assembly Rig (sfd-019-221), Rumble - Scrapper
  // (sfd-089-221), Ferrous Forerunner (sfd-021-221). Rules 187.4 fixes it.
  "Mech::Unit": {
    ...tokenFace("Mech", ["SFD·T01", "VEN·T03", "RAD·T06·SC"]),
    entityId: "Mech::Unit",
    cardType: "Unit",
    might: 3,
    domains: ["Colorless"],
    keywords: [],
    ruleBasis:
      "sfd-076-221 et al. ('3 Might Mech unit token'); rules 187.4 " +
      "(3 [M] Mech, Mech tag); 185.3.b (no domain).",
  },
  // "Play two 1 Might Tentacle unit tokens from Bilgewater." — Up from the
  // Deep (ven-100-166); also Illaoi, Prophet of the Great Kraken
  // (ven-109-166). Rules 187.10 fixes the characteristics.
  "Tentacle::Unit": {
    ...tokenFace("Tentacle", ["VEN·T06"]),
    entityId: "Tentacle::Unit",
    cardType: "Unit",
    might: 1,
    domains: ["Colorless"],
    keywords: [],
    ruleBasis:
      "ven-100-166 / ven-109-166 ('1 Might Tentacle unit token from " +
      "Bilgewater'); rules 187.10 (1 [M] Tentacle, Bilgewater tag), " +
      "185.3.b (no domain).",
  },
  // "Play a 0 Might Shadow Clone unit token." — Zed, From the Shadows
  // (ven-023-166), Death Mark (ven-144-166), Zed, Without a Sound
  // (ven-112-166). Rules 187.11 fixes the base body; the printed
  // "When I attack ..." ability is carried by TOKEN_GRANTED_ABILITIES and
  // copied onto the instance (184.3). The trigger producer is still missing.
  "Shadow Clone::Unit": {
    ...tokenFace("Shadow Clone", ["VEN·T05"], "When I attack, you may banish a unit from your trash. If you do, give me [Assault 4] this turn."),
    entityId: "Shadow Clone::Unit",
    cardType: "Unit",
    might: 0,
    domains: ["Colorless"],
    keywords: [],
    ruleBasis:
      "ven-023-166 / ven-144-166 / ven-112-166 ('0 Might Shadow Clone unit " +
      "token'); rules 187.11 (0 [M] Shadow Clone); 185.3.b (no domain). " +
      "The printed attack ability is carried as a granted-ability descriptor " +
      "and has a real effect executor (184.3 / 187.11) plus the Round 34 B " +
      "`attacked` producer and FEPR settlement (383.4.e / 464.2.c.3).",
  },
  // "Play a ready Reflection unit token ... It becomes a copy ... Give it
  // [Temporary]." — Mirror Image (unl-200-219), LeBlanc - Deceiver
  // (unl-199-219 / unl-235-219). Keeper of Masks (unl-081-219) is NOT a
  // consumer of this text: its tokens are plain, see "Reflection::base".
  //
  // 187.6 fixes the CREATED BODY at 0 Might and domainless. The copy and
  // [Temporary] clauses are applied by the creating effect (184.3), so they
  // are not stored here: a caller that needs them must apply them to the
  // returned instance. No value is inferred from the copy target.
  "Reflection::Unit": {
    ...tokenFace("Reflection", ["unl-t06"]),
    entityId: "Reflection::Unit",
    cardType: "Unit",
    might: 0,
    domains: ["Colorless"],
    keywords: [],
    ruleBasis:
      "unl-199-219 / unl-200-219 / unl-235-219 / unl-081-219 ('Play a ready " +
      "Reflection unit token ... It becomes a copy ... Give it [Temporary]'); " +
      "rules 187.6 (0 [M] Reflection, domainless), 185.3.b (no domain), " +
      "184.3 (copy/Temporary are applied by the creating effect, not printed " +
      "on the 0-Might body). PARTIAL: the ONLY blocker is the COPY clause " +
      "(479.1.b / 479.1.b.1) owned by the Copy/Layer stream; creation, " +
      "ownership, [Temporary] and lifecycle are complete.",
  },
});

/**
 * A non-Unit token variety (187.5 / 187.8 / 187.9).
 *
 * Kept separate from `UnitTokenSpec` so `TOKEN_SPECS` stays a table of Unit
 * bodies only: `createUnitToken` must never be able to build a Gear or a
 * Battlefield. Only Gold has a creation primitive in this stream.
 */
export interface NonUnitTokenSpec extends TokenFace {
  readonly unitsMayMoveHereFromAnywhere?: true;
  readonly entityId: string;
  readonly cardType: "Gear" | "Battlefield";
  readonly domains: readonly string[];
  readonly keywords: readonly string[];
  /** Evidence trail, identical in spirit to `UnitTokenSpec.ruleBasis`. */
  readonly ruleBasis: string;
}

/**
 * The three non-Unit token varieties printed in the pinned snapshot/rules.
 *
 *  - Gold gear token (187.5): "Kill this, [E]: [Reaction] — [Add] [A]."
 *  - Brush battlefield token (187.8).
 *  - Baron Pit battlefield token (187.9).
 *
 * Gold's printed Activated Ability is registered in cards-token.ts
 * (registerGoldTokenAbilities), NOT here: this table stays a pure
 * characteristic table. The Pit declares its movement permission here.
 * The specs exist so no token
 * variety is silently invented or dropped, and so `isTokenEntity` recognises
 * them for lifecycle helpers.
 */
export const NON_UNIT_TOKEN_SPECS: Readonly<Record<string, NonUnitTokenSpec>> =
  Object.freeze({
    "Gold::Gear": {
      ...tokenFace("Gold", ["sfd-t03", "unl-t05", "VEN·T02", "RAD·T05·SC"], "Kill this, [Exhaust]: [Reaction] — [Add] 1 wildcard Power.", ["Gold Buff::Gear", "Gold Buff", "Gold // Buff"]),
      entityId: "Gold::Gear",
      cardType: "Gear",
      domains: ["Colorless"],
      keywords: [],
      ruleBasis:
        "sfd-t03 snapshot token entity (Gear/Token, domain [\"Colorless\"], " +
        "'Kill this, [E]: [Reaction] — [Add] [A].'); rules 187.5 " +
        "(Gold gear token, domainless, printed ability), 185.3.b (no domain). " +
        "The printed ability is registered as an Activated Ability in " +
        "cards-token.ts (Round 30 Stream B). PARTIAL: 430.3 Add timing during " +
        "cost payment and 428 Gear/token death bookkeeping remain open — see " +
        "the module header. (163.2.b wildcard Power was closed in Round 41.)",
    },
    // TODO(r85-bomb): the RAD Bomb token card face / rules entry (no 187.x in
    // core-20260716, no Bomb entity in cards-20260909) is not in the pinned
    // data, so domain is the token convention (185.3.b, domainless =
    // ["Colorless"]) pending confirmation. "0 Might" is the Gear convention:
    // the instance carries might: null, there is no Unit field.
    "Bomb::Gear": {
      ...tokenFace("Bomb", ["RAD·T02·SC"], "[Deathknell] — Deal 2 to an enemy unit here and kill all other Bombs you control here."),
      entityId: "Bomb::Gear",
      cardType: "Gear",
      domains: ["Colorless"],
      keywords: ["deploy"],
      ruleBasis:
        "official-gallery-20261031 Amateur Demolitionist / Ziggs, Short-Fused / " +
        "Explosimian ('play a Bomb gear token to a battlefield. (It has " +
        "[Deploy]. When it dies, deal 2 to an enemy there and kill your other " +
        "Bombs there.)'); 185.3.b (no domain). PARTIAL: only the body and " +
        "creation exist; the death trigger is NOT modelled (428 / triggers.ts " +
        "untouched), so a created Bomb dies silently with no effect.",
    },
    "Brush::Battlefield": {
      ...tokenFace("Brush", ["unl-t03"], "Bird, Cat, Dog, Poro, and Ivern units here have +1 Might. When you score here, you may replace this with the battlefield it replaced."),
      entityId: "Brush::Battlefield",
      cardType: "Battlefield",
      domains: ["Colorless"],
      keywords: [],
      ruleBasis:
        "rules 187.8 (Brush battlefield token: domainless; 'Bird, Cat, Dog, " +
        "Poro, and Ivern units here have +1 [M]' and the score-to-replace " +
        "clause); Navori Fighting Pit / Green Father replace text. Battlefield " +
        "token creation and the replace action are not modelled in this stream.",
    },
    "Baron Pit::Battlefield": {
      ...tokenFace("Baron Pit", ["unl-t01"], "Units can move here from anywhere."),
      entityId: "Baron Pit::Battlefield",
      cardType: "Battlefield",
      unitsMayMoveHereFromAnywhere: true,
      domains: ["Colorless"],
      keywords: [],
      ruleBasis:
        "rules 187.9 (Baron Pit battlefield token: domainless; 'Units can " +
        "move here from anywhere.'); Baron Nashor's 'add the Baron Pit " +
        "battlefield token' text (440.2.b.5, 440.4.b, 369.3).",
    },
  });

// ─── Round 31 Stream D — printed token tags (187.1–187.11) ───

/**
 * Printed tags for every token ENTITY in the pinned pool.
 *
 * Evidence is rules 187.1–187.11, quoted per entry. This table is deliberately
 * separate from `TOKEN_SPECS` / `NON_UNIT_TOKEN_SPECS`:
 *  - those tables are characteristic bodies (Might / domains / keywords) and
 *    must stay the exact eleven printed varieties;
 *  - tags were previously recorded only in `TOKEN_CREATION_SPECS` (which exist
 *    only for five creating texts), so a Bird or Tentacle token created
 *    through `createUnitToken` had no tag at all.
 *
 * Every known entity has an entry, including the empty ones: "this body has
 * no printed tag" (Reflection 187.6, Shadow Clone 187.11, Gold 187.5, Brush
 * 187.8, Baron Pit 187.9) is a fact, not a missing row. A future body added
 * without a tag entry makes creation fail loudly instead of silently
 * inventing or dropping a tag.
 *
 * 185.3.b: tags are not domains. `domains` stays ["Colorless"] at creation for
 * every token; applied Layer effects append domains through
 * `appendTokenDomains` (185.3.b.1), never through tags or the body tables.
 */
export const TOKEN_TAGS: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    // 187.1: "…1 Might and the Recruit tag."
    "Recruit 271 Buff::Unit": Object.freeze(["Recruit"]),
    "Recruit 272 Buff::Unit": Object.freeze(["Recruit"]),
    "Recruit 273 Buff::Unit": Object.freeze(["Recruit"]),
    // 187.2: "…3 Might, the Fae tag, and the Temporary keyword."
    "Sprite 274 Buff::Unit": Object.freeze(["Fae"]),
    // 187.3: "…2 Might and the Shurima tag."
    "Sand Soldier::Unit": Object.freeze(["Shurima"]),
    // 187.4: "…3 Might and the Mech tag."
    "Mech::Unit": Object.freeze(["Mech"]),
    // 187.7: "…1 Might, the Bird tag, and the Deflect keyword."
    "Bird::Unit": Object.freeze(["Bird"]),
    // 187.10: "…1 Might and the Bilgewater tag."
    "Tentacle::Unit": Object.freeze(["Bilgewater"]),
    // 187.6: "…domainless unit token with 0 Might." No tag is printed.
    "Reflection::Unit": Object.freeze([]),
    // 187.11: "…domainless unit token with 0 Might and [rules text]." No tag.
    "Shadow Clone::Unit": Object.freeze([]),
    // 187.5: "A Gold gear token is a domainless gear token with [ability]."
    // No tag is printed for the token itself.
    "Gold::Gear": Object.freeze([]),
    // Bomb gear token (official-gallery-20261031): no tag printed.
    "Bomb::Gear": Object.freeze([]),
    // 187.8 / 187.9: Battlefield tokens. Their text references unit tags, but
    // the token itself has no printed tag.
    "Brush::Battlefield": Object.freeze([]),
    "Baron Pit::Battlefield": Object.freeze([]),
  });

export const tokenBodies = Object.freeze([...Object.values(TOKEN_SPECS), ...Object.values(NON_UNIT_TOKEN_SPECS)]);

export function tokenKeys(body: UnitTokenSpec | NonUnitTokenSpec): string[] {
  return [body.entityId, body.entityId.split("::")[0]!, ...body.aliases, ...body.printingIds];
}

const byKey = new Map<string, UnitTokenSpec | NonUnitTokenSpec>();
for (const body of tokenBodies) {
  for (const key of tokenKeys(body)) {
    const normalized = key.toLowerCase();
    const existing = byKey.get(normalized);
    if (existing && existing !== body) throw new Error(`Conflicting token key: ${key}`);
    byKey.set(normalized, body);
  }
}

export function tokenDefinitionFor(key: string) {
  return byKey.get(key.trim().toLowerCase());
}

export function tokenDefinitionEntries() {
  return Array.from(byKey.entries());
}

export function tokenRulesText(body: UnitTokenSpec | NonUnitTokenSpec): string {
  const keywords = body.keywords.map(keyword => `[${keyword[0]!.toUpperCase()}${keyword.slice(1)}]`);
  return [...keywords, body.abilityText].filter(Boolean).join(" ");
}
