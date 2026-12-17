/**
 * Global state invariants (Phase 1.5 acceptance requirements).
 *
 * Every card instance must:
 *  1. appear in exactly ONE zone (global uniqueness + conservation);
 *  2. have its `zone` field consistent with the array it lives in;
 *  3. respect rule 056: cards a player owns may never sit in a non-Board
 *     zone belonging to another player — engine-wise, every card inside a
 *     player's non-Board zone arrays must be owned (and controlled) by that
 *     player;
 *  4. battlefield units must carry a consistent battlefieldIndex.
 *
 * Unsupported / inconsistent states must be detectable, never silent.
 */
import type { GameState, CardInstance, PlayerState } from "./types.js";

export interface InvariantViolation {
  rule: string;
  message: string;
}

interface Bucket {
  cards: CardInstance[];
  expectedZone: string;
  /** null → battlefields (bfIndex checked separately) */
  player: number | null;
  label: string;
  /** set for battlefield buckets */
  bfIndex?: number;
}

function collectBuckets(state: GameState): Bucket[] {
  const buckets: Bucket[] = [];
  for (const p of state.players) {
    const nonBoard: Array<[CardInstance[], string]> = [
      [p.hand, "hand"],
      [p.mainDeck, "mainDeck"],
      [p.runeDeck, "runeDeck"],
      [p.trash, "trash"],
      [p.banishment, "banishment"],
      [p.base, "base"],
      [p.runeBoard, "runeBoard"],
    ];
    for (const [cards, zone] of nonBoard) {
      buckets.push({ cards, expectedZone: zone, player: p.id, label: `p${p.id}.${zone}` });
    }
    buckets.push({ cards: [p.legendZone], expectedZone: "legendZone", player: p.id, label: `p${p.id}.legendZone` });
    // 107.4.d.1 / 174.2.b: legends CREATED during play live in the Legend Zone
    // alongside the Champion Legend. They are checked with the same bucket
    // rules (unique instance, zone field, rule 056 ownership/control), plus
    // their own type check — only a Legend may occupy this container.
    if (p.createdLegends) {
      buckets.push({
        cards: p.createdLegends,
        expectedZone: "legendZone",
        player: p.id,
        label: `p${p.id}.createdLegends`,
      });
    }
    if (p.championZone) {
      buckets.push({ cards: [p.championZone], expectedZone: "championZone", player: p.id, label: `p${p.id}.championZone` });
    }
  }
  for (const bf of state.battlefields) {
    buckets.push({ cards: bf.units, expectedZone: "battlefield", player: null, label: `bf${bf.index}.units`, bfIndex: bf.index });
    // B7 — 830.1.b.3: Deploy Gear resting at a Battlefield (never recalled).
    // Same zone/index expectations as a battlefield unit, but a GEAR bucket:
    // it must not be conflated with `units` (148.2).
    if (bf.deployGears !== undefined) {
      buckets.push({ cards: bf.deployGears, expectedZone: "battlefield", player: null, label: `bf${bf.index}.deployGears`, bfIndex: bf.index });
    }
  }
  // Chain items' spell cards (rule 359.3.a: spells linger on the Chain).
  for (let i = 0; i < state.chain.length; i++) {
    const card = state.chain[i]!.card;
    if (card) {
      buckets.push({ cards: [card], expectedZone: "chain", player: null, label: `chain[${i}]` });
    }
  }
  return buckets;
}

/**
 * Validate all zone/uniqueness/ownership invariants.
 * Returns a list of violations (empty list = state is consistent).
 */
export function validateInvariants(state: GameState): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const seen = new Map<string, string>();

  for (const bucket of collectBuckets(state)) {
    for (const card of bucket.cards) {
      // 182: a Gear's controller is always a player of this duel.
      if (card.cardType === "Gear" && card.controllerId !== 0 && card.controllerId !== 1) {
        violations.push({
          rule: "gear-controller",
          message: `gear ${card.instanceId} has controllerId=${String(card.controllerId)} (not a player)`,
        });
      }

      // 1. global uniqueness
      const firstLocation = seen.get(card.instanceId);
      if (firstLocation !== undefined) {
        violations.push({
          rule: "zone-uniqueness",
          message: `instance ${card.instanceId} exists in both ${firstLocation} and ${bucket.label}`,
        });
      } else {
        seen.set(card.instanceId, bucket.label);
      }

      // 2. zone field matches actual location
      if (card.zone !== bucket.expectedZone) {
        violations.push({
          rule: "zone-field",
          message: `instance ${card.instanceId} in ${bucket.label} has zone="${card.zone}" (expected "${bucket.expectedZone}")`,
        });
      }

      // 3. ownership of non-Board zones (rule 056)
      if (bucket.player !== null) {
        const owner: PlayerState = state.players[card.ownerId];
        if (card.ownerId !== bucket.player) {
          violations.push({
            rule: "056-ownership",
            message: `instance ${card.instanceId} (owner p${card.ownerId}) found in ${bucket.label} of p${bucket.player}`,
          });
        } else if (card.controllerId !== card.ownerId && bucket.expectedZone !== "base") {
          // control only meaningfully diverges on the board (base/battlefield)
          violations.push({
            rule: "controller-consistency",
            message: `instance ${card.instanceId} in non-board zone ${bucket.label} has controller p${card.controllerId} != owner p${card.ownerId}`,
          });
        }
        void owner;
      }

      // 4. battlefield index consistency
      if (bucket.expectedZone === "battlefield") {
        if (card.battlefieldIndex !== bucket.bfIndex) {
          violations.push({
            rule: "battlefield-index",
            message: `instance ${card.instanceId} in bf${bucket.bfIndex} has battlefieldIndex=${card.battlefieldIndex}`,
          });
        }
      }
    }
  }

  // 174.2.b / 107.4.d.1 — the created-legend container holds only Legends.
  // (Their zone/ownership/uniqueness are covered by the bucket pass above;
  // the type is the one rule the generic bucket cannot express.)
  for (const p of state.players) {
    for (const card of p.createdLegends ?? []) {
      if (card.cardType !== "Legend") {
        violations.push({
          rule: "174.2.b",
          message: `created legend ${card.instanceId} in p${p.id}.createdLegends is a ${card.cardType}, not a Legend`,
        });
      }
    }
  }

  // battlefields array shape
  const setupFields = state.battlefields.filter(field => field.createdBy === undefined);
  if (setupFields.length !== 2 || setupFields.some((field, index) => field.index !== index)) {
    violations.push({
      rule: "battlefield-count",
      message: "Duel requires two setup battlefields followed only by effect-created slots",
    });
  }
  state.battlefields.forEach((bf, i) => {
    if (bf.index !== i) {
      violations.push({ rule: "battlefield-index", message: `battlefields[${i}].index = ${bf.index}` });
    }
    const combatHere = state.activeShowdown?.combat && state.activeShowdown.battlefieldIndex === bf.index;
    const lacksRoles = bf.attackerId === null || bf.defenderId === null;
    if (bf.contested && lacksRoles && (combatHere || bf.contestedBy === undefined)) {
      violations.push({
        rule: "contested-designations",
        message: `battlefield ${i} is contested but attacker/defender designations are missing`,
      });
    }
  });

  // timing-state consistency (rules 307/313/331/343)
  const closed = state.chain.length > 0;
  if (state.activeShowdown === null && state.turnState !== "neutral") {
    violations.push({ rule: "343-turn-state", message: `no active Showdown but turnState="${state.turnState}"` });
  }
  if (state.activeShowdown !== null && state.turnState !== "showdown") {
    violations.push({ rule: "343-turn-state", message: `active Showdown but turnState="${state.turnState}"` });
  }
  if (state.activeShowdown !== null && state.focusHolderId === null) {
    violations.push({ rule: "313-focus", message: "a Showdown is in progress but no player has Focus (rule 313/345)" });
  }
  if (state.activeShowdown === null && state.focusHolderId !== null) {
    violations.push({ rule: "313.5-focus", message: `Focus holder ${state.focusHolderId} exists in a Neutral State (rule 313.5)` });
  }
  if (closed && state.phase === "setup") {
    violations.push({ rule: "331-closed", message: "a Chain exists during setup" });
  }

  // game-over consistency
  if (state.isGameOver) {
    if (state.phase !== "gameOver") {
      violations.push({ rule: "gameover-phase", message: `isGameOver=true but phase="${state.phase}"` });
    }
    if (state.winnerId === null) {
      violations.push({ rule: "gameover-winner", message: "isGameOver=true but winnerId is null" });
    }
  } else if (state.winnerId !== null) {
    violations.push({ rule: "gameover-winner", message: `isGameOver=false but winnerId=${state.winnerId}` });
  }

  return violations;
}

/** Validate and throw on the first violation (for replay harnesses). */
export function assertInvariants(state: GameState): void {
  const violations = validateInvariants(state);
  if (violations.length > 0) {
    const details = violations.map((v) => `[${v.rule}] ${v.message}`).join("; ");
    throw new Error(`Invariant violations: ${details}`);
  }
}
