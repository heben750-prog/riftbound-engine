/**
 * WP-E — 355.7 target kinds and Picks ≠ Chooses.
 *
 * 355.7: a selection may name Game Objects, Players or Zones. A Pick is NOT a
 * Target (only a Choose is): it does not run 355.9 legality at play time, pays
 * no Deflect (809.1.c), cannot be redirected, and fires no "when chosen"
 * targeting trigger family (383.4.b).
 *
 * Player and Zone selections live in their OWN id space — `player:<n>` and
 * `zone:<n>:<zone>` — so they can never collide with a card `instanceId`.
 * No current card uses either kind or Picks (ZERO_CARD_DEPENDENCY): every
 * helper here is the identity for a legacy TargetSpec (object / chooses).
 */
import type { TargetSpec, TriggerTargetSpec } from "./carddefs.js";
import type { GameState, PlayerId } from "./types.js";

export type TargetKind = "object" | "player" | "zone";
export type SelectionMode = "chooses" | "picks";

/** Zones nameable as a Zone selection (108). */
export const SELECTABLE_ZONES = ["hand", "mainDeck", "trash", "base", "runeDeck", "championZone"] as const;
export type SelectableZone = (typeof SELECTABLE_ZONES)[number];

export interface PlayerTarget {
  readonly kind: "player";
  readonly playerId: PlayerId;
}

export interface ZoneTarget {
  readonly kind: "zone";
  readonly ownerId: PlayerId;
  readonly zone: SelectableZone;
}

/** A normalized selection made under `selectionMode: "picks"`. */
export interface Pick {
  readonly selectionMode: "picks";
  readonly targetKind: TargetKind;
  readonly ids: readonly string[];
}

export type SelectionCheck = { valid: true } | { valid: false; error: string };

const PLAYER_ID_RE = /^player:(\d+)$/;
const ZONE_ID_RE = /^zone:(\d+):([A-Za-z]+)$/;

type SpecShape = { targetKind?: TargetKind; selectionMode?: SelectionMode };

export function targetKindOf(spec: SpecShape): TargetKind {
  return spec.targetKind ?? "object";
}

export function selectionModeOf(spec: SpecShape): SelectionMode {
  return spec.selectionMode ?? "chooses";
}

/** 355.7: only a Choose makes its selection "targeted" (Picks do not). */
export function isTargeting(spec: { selectionMode?: SelectionMode }): boolean {
  return (spec.selectionMode ?? "chooses") === "chooses";
}

/**
 * Whether a selection may fire "when chosen / becomes the target" triggers
 * (383.4.b family), be redirected, or pay Deflect. Only Chooses on Game
 * Objects: Players/Zones carry no Deflect, and Picks are never targeted.
 */
export function isDeflectableSelection(spec: SpecShape): boolean {
  return isTargeting(spec) && targetKindOf(spec) === "object";
}

export function playerTargetId(playerId: PlayerId): string {
  return `player:${playerId}`;
}

export const chooseAnOpponent: TriggerTargetSpec = {
  targetKind: "player",
  description: "choose an opponent",
  countMin: 1,
  countMax: 1,
  isValid: (state, target, _chosen, controllerId) => {
    const parsed = parsePlayerTarget(target, state.players.length);
    return parsed !== undefined && parsed.playerId !== controllerId;
  },
};

export function zoneTargetId(ownerId: PlayerId, zone: SelectableZone): string {
  return `zone:${ownerId}:${zone}`;
}

/** Parse a `player:<n>` id; `undefined` when malformed or out of range. */
export function parsePlayerTarget(id: string, playerCount = 2): PlayerTarget | undefined {
  const m = PLAYER_ID_RE.exec(id);
  if (!m) return undefined;
  const n = Number(m[1]);
  if (!Number.isInteger(n) || n < 0 || n >= playerCount) return undefined;
  return { kind: "player", playerId: n as PlayerId };
}

/** Parse a `zone:<n>:<zone>` id; `undefined` when malformed or not a known zone. */
export function parseZoneTarget(id: string, playerCount = 2): ZoneTarget | undefined {
  const m = ZONE_ID_RE.exec(id);
  if (!m) return undefined;
  const n = Number(m[1]);
  const zone = m[2] as SelectableZone;
  if (!Number.isInteger(n) || n < 0 || n >= playerCount) return undefined;
  if (!(SELECTABLE_ZONES as readonly string[]).includes(zone)) return undefined;
  return { kind: "zone", ownerId: n as PlayerId, zone };
}

/** Normalize a Pick: well-formed ids for its kind, no duplicates (355.9 set). */
export function normalizePick(
  targetKind: TargetKind,
  ids: readonly string[],
  playerCount = 2,
): Pick {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new Error(`Duplicate pick ${id} (rule 355.7)`);
    seen.add(id);
    if (targetKind === "player" && !parsePlayerTarget(id, playerCount)) {
      throw new Error(`Malformed player pick "${id}" (rule 355.7)`);
    }
    if (targetKind === "zone" && !parseZoneTarget(id, playerCount)) {
      throw new Error(`Malformed zone pick "${id}" (rule 355.7)`);
    }
  }
  return { selectionMode: "picks", targetKind, ids: [...ids] };
}

/** Candidate ids for a player/zone spec, filtered by the spec's own predicate. */
export function enumerateNonObjectCandidates(
  state: GameState,
  spec: TargetSpec,
  controllerId: PlayerId,
): string[] {
  const kind = targetKindOf(spec);
  if (kind === "object") return [];
  const pool: string[] = [];
  for (let p = 0; p < state.players.length; p++) {
    if (kind === "player") pool.push(playerTargetId(p as PlayerId));
    else for (const zone of SELECTABLE_ZONES) pool.push(zoneTargetId(p as PlayerId, zone));
  }
  return pool.filter((id) => spec.isValid(state, id, [], controllerId));
}

/**
 * Check one selected id against its spec. `undefined` = legacy path (object +
 * chooses): the caller keeps its pre-WP-E checks untouched.
 *  - picks/object : no 355.9 legality (a Pick is not a Target) → valid.
 *  - player/zone  : id must be well-formed; Chooses additionally run `isValid`.
 */
export function checkSelectedId(
  state: GameState,
  spec: TargetSpec,
  id: string,
  chosenInGroup: string[],
  allChosen: string[],
  controllerId: PlayerId,
): SelectionCheck | undefined {
  const kind = targetKindOf(spec);
  const picks = !isTargeting(spec);
  if (kind === "object" && !picks) return undefined;
  const players = state.players.length;
  if (kind === "player" && !parsePlayerTarget(id, players)) {
    return { valid: false, error: `Invalid player selection "${id}" (rule 355.7)` };
  }
  if (kind === "zone" && !parseZoneTarget(id, players)) {
    return { valid: false, error: `Invalid zone selection "${id}" (rule 355.7)` };
  }
  if (picks) return { valid: true };
  if (!spec.isValid(state, id, chosenInGroup, controllerId)) {
    return { valid: false, error: `Invalid target ${id} for "${spec.description}" (rule 355.9)` };
  }
  if (spec.isValidInGroupContext && !spec.isValidInGroupContext(state, id, chosenInGroup, allChosen, controllerId)) {
    return { valid: false, error: `Invalid target ${id} for "${spec.description}" (cross-group constraint, rule 355.9)` };
  }
  return { valid: true };
}

/**
 * The ids of a flat, group-ordered choice that are Deflect-able Targets
 * (809.1.c): Chooses on Game Objects only. Identity when no spec opts out.
 */
export function deflectableTargetIds(
  specs: readonly (SpecShape & { countMin: number })[],
  flat: readonly string[],
): readonly string[] {
  if (specs.every(isDeflectableSelection)) return flat;
  const out: string[] = [];
  let offset = 0;
  for (let gi = 0; gi < specs.length; gi++) {
    const spec = specs[gi]!;
    const count = gi === specs.length - 1 ? flat.length - offset : spec.countMin;
    if (isDeflectableSelection(spec)) out.push(...flat.slice(offset, offset + count));
    offset += count;
  }
  return out;
}
