/**
 * M6 — Naming a tag (rules 759–763; The List, unl-138-219).
 *
 * Rule evidence (Core Rules, rule lock core-20261009):
 *  - 760: a Game Effect may instruct a player to name a card, type, or tag.
 *  - 763: when instructed to name a tag, a player cannot name a tag that does
 *    not exist on cards or tokens in Riftbound.
 *  - 763.1: the closed list of tags that exist (`NAMEABLE_TAGS` below, copied
 *    verbatim from the rule text).
 *  - 355.1: "as you play this" is a play-time choice, answered BEFORE the card
 *    enters the Board — see play-time-window.ts / actions.ts.
 *
 * WHAT THIS MODULE OWNS
 *  - The 763.1 table (frozen constant) and its membership test. Validation
 *    accepts the WHOLE table (a player may name any tag that exists, even one
 *    nothing on the table carries), and rejects everything else explicitly.
 *  - The deterministic, capped ENUMERATION of nameable tags for the legal-action
 *    list / AI. The cap is an enumeration bound only; it never narrows validation.
 *  - The effective-tag read used to match a named tag against a unit.
 *
 *  - A printed choice list can restrict an election to a subset of 763.1.
 */
import { cardTagsOf } from "./cost-modification.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";

/**
 * 763.1 — "The following tags exist in Riftbound". Verbatim, in the printed
 * order. Pinned against the card snapshot by tests (every snapshot tag must be
 * on this list; the only list members the snapshot lacks are pinned too).
 */
export const NAMEABLE_TAGS: readonly string[] = Object.freeze([
  "Ahri", "Akali", "Akshan", "Ambessa", "Anivia", "Annie", "Aphelios", "Ashe", "Azir",
  "Bandle City", "Bard", "Bilgewater", "Bird", "Blitzcrank", "Bomb", "Caitlyn", "Cat",
  "Darius", "Demacia", "Demon", "Diana", "Dog", "Dr. Mundo", "Dragon", "Draven", "Ekko",
  "Elite", "Equipment", "Evelynn", "Ezreal", "Fae", "Fiora", "Fizz", "Freljord", "Galio",
  "Gangplank", "Garen", "Graves", "Heimerdinger", "Hwei", "Icathia", "Illaoi", "Ionia",
  "Irelia", "Ivern", "Ixtal", "Janna", "Jarvan IV", "Jax", "Jayce", "Jhin", "Jinx",
  "K'Sante", "Kai'Sa", "Karma", "Karthus", "Katarina", "Kathkan", "Kayle", "Kayn",
  "Kennen", "Kha'Zix", "Kog'Maw", "LeBlanc", "Lee Sin", "Leona", "Lillia", "Lucian",
  "Lulu", "Lux", "Malzahar", "Master Yi", "Mech", "Mel", "Miss Fortune", "Mordekaiser",
  "Morgana", "Mount Targon", "Nami", "Nasus", "Neeko", "Nidalee", "Nilah", "Nocturne",
  "Noxus", "Orianna", "Ornn", "Piltover", "Pirate", "Poppy", "Poro", "Pyke", "Qiyana",
  "Recruit", "Rek'Sai", "Rell", "Renata Glasc", "Renekton", "Rengar", "Riven", "Rumble",
  "Sentinel", "Seraphine", "Sett", "Shadow Isles", "Shen", "Shurima", "Sivir", "Sona",
  "Soraka", "Spider", "Spirit", "Swain", "Syndra", "Taric", "Teemo", "The Void",
  "Trifarian", "Tryndamere", "Twisted Fate", "Udyr", "Vayne", "Vex", "Vi", "Viktor",
  "Volibear", "Warwick", "Xerath", "Xin Zhao", "Yasuo", "Yone", "Yordle", "Yuumi", "Zaun",
  "Zed", "Ziggs", "Zilean",
]);

const NAMEABLE_TAG_SET: ReadonlySet<string> = new Set(NAMEABLE_TAGS);

/** Enumeration bound for the legal-action list (validation is NOT bounded by it). */
export const NAMED_TAG_ENUMERATION_CAP = 64;

/** 763 / 763.1 — does this tag exist in Riftbound? Exact, case-sensitive match. */
export function isNameableTag(tag: unknown): tag is string {
  return typeof tag === "string" && NAMEABLE_TAG_SET.has(tag);
}

/**
 * 763 — explicit validation of a named tag. Returns an error string (with the
 * rule reference) or null when the tag exists. Never normalises the input:
 * "demacia" is not "Demacia" (the engine does not guess what a player meant).
 */
export function namedTagError(tag: unknown, allowed?: readonly string[]): string | null {
  if (typeof tag !== "string" || tag.length === 0) {
    return "Naming a tag requires a tag name (759–760)";
  }
  if (!NAMEABLE_TAG_SET.has(tag)) {
    return `"${tag}" is not a tag that exists in Riftbound (763.1)`;
  }
  if (allowed && !allowed.includes(tag)) return `Choose one of ${allowed.join(", ")} (355.1)`;
  return null;
}

/**
 * Effective tags of a board card for matching a named tag. Tokens carry their
 * tags on the instance, printed Daisy-family tags come from the printed table
 * (cost-modification.ts::cardTagsOf) — the ONE existing read primitive.
 */
export function effectiveTagsOf(card: CardInstance, state?: GameState): readonly string[] {
  return cardTagsOf(card, state);
}

/** 763 / The List — does `card` carry the tag the source Gear named? */
export function cardHasNamedTag(card: CardInstance, namedTag: string | undefined, state?: GameState): boolean {
  if (namedTag === undefined) return false;
  return effectiveTagsOf(card, state).includes(namedTag);
}

/** Cards of one player's PUBLIC-or-own zones, in a fixed order (never the decks). */
function ownVisibleCards(state: GameState, playerId: PlayerId): CardInstance[] {
  const p = state.players[playerId];
  const out: CardInstance[] = [...p.hand, ...p.trash, ...p.banishment];
  if (p.championZone) out.push(p.championZone);
  out.push(p.legendZone);
  return out;
}

/** Opponent cards that are public: Trash and Banishment (never Hand, decks, or facedown). */
function publicCards(state: GameState, playerId: PlayerId): CardInstance[] {
  const p = state.players[playerId];
  return [...p.trash, ...p.banishment].filter((c) => !c.hidden);
}

/** Board objects of both players: bases, then battlefield units and deploy gear. */
function boardCards(state: GameState): CardInstance[] {
  const out: CardInstance[] = [];
  for (const p of state.players) out.push(...p.base);
  for (const bf of state.battlefields) {
    out.push(...bf.units.filter((u) => !u.hidden));
    if (bf.deployGears !== undefined) out.push(...bf.deployGears);
  }
  return out;
}

/**
 * 759–763.1 — the tags offered to `playerId` when a name-a-tag window is open.
 *
 * Deterministic order, deduplicated, bounded by `cap` (default 64):
 *   1. tags on objects on the Board (both players; non-hidden);
 *   2. tags in the player's OWN zones (Hand, Trash, Banishment, Champion, Legend);
 *   3. tags in the OPPONENT's public zones (Trash, Banishment);
 *   4. the rest of the 763.1 table in plain code-unit alphabetical order.
 * Within a group, order is discovery order (fixed zone and array order). Only
 * 763.1 members are ever returned. NEVER reads the opponent's Hand, either
 * deck, or facedown cards — an observation-safe set (425.1).
 */
export function enumerateNameableTags(
  state: GameState,
  playerId: PlayerId,
  cap: number = NAMED_TAG_ENUMERATION_CAP,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const take = (tag: string): boolean => {
    if (out.length >= cap) return false;
    if (!NAMEABLE_TAG_SET.has(tag) || seen.has(tag)) return true;
    seen.add(tag);
    out.push(tag);
    return true;
  };
  const sweep = (cards: readonly CardInstance[]): boolean => {
    for (const card of cards) {
      for (const tag of effectiveTagsOf(card, state)) {
        if (!take(tag)) return false;
      }
    }
    return true;
  };
  const opponent: PlayerId = (playerId === 0 ? 1 : 0) as PlayerId;
  if (sweep(boardCards(state)) && sweep(ownVisibleCards(state, playerId)) && sweep(publicCards(state, opponent))) {
    // 4. fill: plain code-unit order (never localeCompare — it is locale dependent).
    const rest = NAMEABLE_TAGS.filter((t) => !seen.has(t)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const tag of rest) if (!take(tag)) break;
  }
  return out;
}
