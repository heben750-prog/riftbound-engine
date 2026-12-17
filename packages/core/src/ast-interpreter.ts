/**
 * Restricted AST interpreter (Phase 2A.2 → 2A.2.1).
 *
 * Executes a canonical CompiledCardEffect (compiled-ir.ts) by calling ONLY
 * Rules Engine primitives that are already implemented and verified. It MUST
 * NOT:
 *  - evaluate or execute arbitrary JavaScript from card text;
 *  - bypass the formal action resolver / cost payment / target validation /
 *    chain / replay system;
 *  - directly mutate GameState fields outside the approved primitives.
 *
 * The interpreter operates at RESOLUTION time, inside the normal chain
 * resolution flow (timing.resolveNewestFinalized): the caller has already
 * validated the action, paid costs, locked targets and placed the item on the
 * chain. The interpreter receives the same ResolveContext a
 * CardDefinition.resolve() would.
 *
 * Target references are bound HERE (at resolution) from the targets locked at
 * legal-play time — never at compile time. A target that has become illegal by
 * resolution is skipped per rule 359.3.e.5, exactly like the dedicated
 * handlers (so the handler and AST paths are rule-equivalent).
 *
 * Unsupported instructions throw — they are NEVER silently skipped.
 */
import type { GameState, PlayerId } from "./types.js";
import type { ResolveContext } from "./carddefs.js";
import { drawCards, modifyMight, dealDamage, findUnit } from "./effects.js";
import {
  bindTargetRef,
  createSlots,
  isValidSlotName,
  type CompiledCardEffect,
  type IRInstruction,
  type IRSlots,
} from "./compiled-ir.js";

/** A board unit check identical to the one used by the real card handlers. */
function isBoardUnitViaEngine(state: GameState, instanceId: string): boolean {
  // 108.3: the Champion Zone is Non-Board; findUnit also searches it, so
  // accept only Units whose zone is base/battlefield (same as the handlers).
  const unit = findUnit(state, instanceId);
  return unit !== undefined && (unit.zone === "base" || unit.zone === "battlefield");
}

/**
 * Execute a compiled effect through the formal Rules Engine primitives.
 *
 * Every instruction dispatches to a verified engine primitive using the SAME
 * arguments the dedicated handler would (same sourceEntityId / sourceInstanceId
 * provenance, same 359.3.e.5 mistarget guard). Unknown op codes throw
 * UnsupportedCompiledInstruction.
 */
export function executeCompiledEffect(
  state: GameState,
  effect: CompiledCardEffect,
  ctx: ResolveContext,
): void {
  const controllerId = ctx.item.controllerId as PlayerId;
  // C-3: slots are scoped to this resolution. A caller-supplied map is shared
  // as-is; otherwise a fresh map. Instructions without `bindAs` never write it.
  const slots: IRSlots = ctx.slots ?? createSlots();
  for (const instr of effect.instructions) {
    executeInstruction(state, effect, instr, ctx, controllerId, slots);
  }
}

// ─── Clause scoping (rule 135.2.b.5.b) ──────────────────────

/**
 * A predicate on the resolving game state for a conditional clause.
 *
 * Rule 135.2.b.5.a: the condition under which an action is performed is part
 * of the instruction's complement, so it is evaluated at execution time. The
 * predicate MUST be deterministic and read only engine state (never RNG).
 */
export type IRCondition = (state: GameState, ctx: ResolveContext) => boolean;

/**
 * One clause of a sentence (135.2.b.5.a: a sentence is a sequence of
 * instructions separated by commas / "then" / "and").
 *
 * `condition` present = this clause carries a conditional clause ("If …,").
 */
export interface IRClause {
  condition?: IRCondition;
  /** The clause's instructions, in printed order. */
  instructions: IRInstruction[];
}

/** An instruction plus the guards that gate its execution. */
export interface ScopedInstruction {
  clauseIndex: number;
  instruction: IRInstruction;
  /**
   * Guards in evaluation order. ALL must be true for the instruction to
   * execute (135.2.b.5.b: "in order for either of the instructions … to
   * execute, the condition must be true").
   */
  guards: IRCondition[];
}

/**
 * Rule 135.2.b.5.b — a conditional clause that introduces a sentence applies
 * to every subsequent clause in that sentence; a conditional clause that
 * appears later applies only to the clause it introduces.
 *
 * The official example is decisive: in "[Action][>] [E]: If it's your turn,
 * move a friendly unit … and if I'm [Empowered], ready it", the FIRST
 * conditional clause ("If it's your turn") gates both instructions, while the
 * second ("if I'm [Empowered]") gates only "ready it".
 *
 * Therefore the scope is positional: the sentence-leading conditional clause
 * (clause 0) becomes a sentence-wide guard; any other clause's condition is
 * local to that clause. Guards are never applied retroactively.
 *
 * This is a PURE transformation of the compiled clause list: it never reads
 * game state and never re-orders instructions, so the compiled IR remains the
 * single execution order and no completeness decision of the legacy (flat)
 * IR path is changed.
 */
export function leadingConditionScope(clauses: readonly IRClause[]): ScopedInstruction[] {
  const scoped: ScopedInstruction[] = [];
  const leading = clauses[0]?.condition;
  clauses.forEach((clause, clauseIndex) => {
    // The leading conditional clause guards every later clause; the clause's
    // own condition always guards its own instructions (a sentence-leading
    // clause guards itself too — applying a condition twice is idempotent).
    const guards: IRCondition[] = [];
    if (clauseIndex > 0 && leading !== undefined) guards.push(leading);
    if (clause.condition !== undefined) guards.push(clause.condition);
    for (const instruction of clause.instructions) {
      scoped.push({ clauseIndex, instruction, guards });
    }
  });
  return scoped;
}

/**
 * Execute a compiled sentence with rule 135.2.b.5.b scoping.
 *
 * A clause whose effective guards are false is SKIPPED as a whole — its
 * instructions do not execute at all (135.2.b.5.b) — and the skip is logged so
 * the resolution trace shows why. Skipping is not an error: the condition is
 * part of the instruction's complement, not a legality requirement.
 *
 * Every executed instruction still goes through `executeInstruction`, so the
 * same primitives, mistarget guards (359.3.e.5) and UnsupportedCompiledInstruction
 * failures apply unchanged.
 */
export function executeClauses(
  state: GameState,
  effect: CompiledCardEffect,
  clauses: readonly IRClause[],
  ctx: ResolveContext,
): void {
  const controllerId = ctx.item.controllerId as PlayerId;
  const slots: IRSlots = ctx.slots ?? createSlots();
  for (const scoped of leadingConditionScope(clauses)) {
    if (!scoped.guards.every((guard) => guard(state, ctx))) {
      ctx.log(
        `AST[${effect.entityId}]: clause ${scoped.clauseIndex} condition false — instruction skipped (135.2.b.5.b)`,
      );
      continue;
    }
    executeInstruction(state, effect, scoped.instruction, ctx, controllerId, slots);
  }
}

function executeInstruction(
  state: GameState,
  effect: CompiledCardEffect,
  instr: IRInstruction,
  ctx: ResolveContext,
  controllerId: PlayerId,
  slots: IRSlots,
): void {
  // C-3: an unvalidated IR must not write a prototype key / blank name (or an
  // explicit undefined) into the slot map. Same rule as validateBindAs; fail
  // explicitly BEFORE the instruction mutates any state.
  const bindAs: unknown = (instr as { bindAs?: unknown }).bindAs;
  if (Object.hasOwn(instr, "bindAs") && !isValidSlotName(bindAs)) {
    throw new UnsupportedCompiledInstruction(
      effect.entityId,
      `${instr.op} invalid bindAs "${String(bindAs)}"`,
    );
  }
  switch (instr.op) {
    case "DRAW_CARDS": {
      // Progress Day path: drawCards delegates to drawWithBurnOut, so each
      // draw independently Burn Outs — identical to the handler primitive.
      if (instr.player !== "controller") {
        throw new UnsupportedCompiledInstruction(
          effect.entityId,
          `DRAW_CARDS unsupported player "${String((instr as { player: string }).player)}"`,
        );
      }
      // `bindAs` reads the hand diff (cards that entered the hand), so the
      // draw itself is the same primitive call with or without a binding.
      const handBefore =
        instr.bindAs === undefined
          ? undefined
          : new Set(state.players[controllerId].hand.map((c) => c.instanceId));
      drawCards(state, controllerId, instr.count, ctx.rng);
      if (instr.bindAs !== undefined && handBefore !== undefined) {
        slots[instr.bindAs] = state.players[controllerId].hand
          .filter((c) => !handBefore.has(c.instanceId))
          .map((c) => c.instanceId);
      }
      ctx.log(
        `AST[${effect.entityId}]: controller draws ${instr.count} (Burn Out-aware)`,
      );
      return;
    }

    case "MODIFY_MIGHT": {
      // Bind the symbolic target reference to the play-time-locked target.
      const targetId = bindTargetRef(
        instr.target,
        ctx.item.targetInstanceIds,
        ctx.item.instanceId,
        slots,
      );
      // Rule 359.3.e.5: a target no longer on the board at resolution is
      // unaffected; the instruction is ignored (the rest still execute).
      if (!targetId || !isBoardUnitViaEngine(state, targetId)) {
        ctx.log(
          `AST[${effect.entityId}]: MODIFY_MIGHT target mistargeted — instruction ignored (359.3.e.5)`,
        );
        return;
      }
      modifyMight(
        state,
        targetId,
        instr.amount,
        instr.duration,
        effect.entityId,
        ctx.item.instanceId,
      );
      if (instr.bindAs !== undefined) slots[instr.bindAs] = [targetId];
      ctx.log(
        `AST[${effect.entityId}]: ${targetId} gets ${instr.amount >= 0 ? "+" : ""}${instr.amount} Might (${instr.duration})`,
      );
      return;
    }

    case "DEAL_DAMAGE": {
      // Bind the symbolic target reference to the play-time-locked target.
      const targetId = bindTargetRef(
        instr.target,
        ctx.item.targetInstanceIds,
        ctx.item.instanceId,
        slots,
      );
      // Rule 359.3.e.5: a target no longer on the board at resolution is
      // unaffected; the instruction is ignored (the rest still execute).
      if (!targetId || !isBoardUnitViaEngine(state, targetId)) {
        ctx.log(
          `AST[${effect.entityId}]: DEAL_DAMAGE target mistargeted — instruction ignored (359.3.e.5)`,
        );
        return;
      }
      // Rule 418.6.b: structured damage attribution. The spell is the damage
      // source (sourceType="spell") and the spell's controller is the
      // responsible player — identical to the dedicated damage handlers
      // (e.g. Bellows Breath's dealDamageEffect calls). Lethal damage is
      // applied to unit.damage here; the actual kill/trash happens in the
      // trailing Cleanup (rule 323.4), same as the handler path.
      dealDamage(state, {
        sourceObjectId: effect.entityId,
        sourceType: "spell",
        responsiblePlayerId: controllerId,
        targetUnitId: targetId,
        baseAmount: instr.amount,
        damageProperties: {},
        originatingEffectId: effect.entityId,
      });
      if (instr.bindAs !== undefined) slots[instr.bindAs] = [targetId];
      ctx.log(
        `AST[${effect.entityId}]: deal ${instr.amount} to ${targetId} (source=spell, responsible=${controllerId})`,
      );
      return;
    }

    default: {
      // Exhaustive check: an unrepresentable op MUST throw, never skip.
      const exhaustive: never = instr;
      throw new UnsupportedCompiledInstruction(
        effect.entityId,
        JSON.stringify(exhaustive),
      );
    }
  }
}

/** Thrown when the interpreter encounters an instruction it cannot execute. */
export class UnsupportedCompiledInstruction extends Error {
  constructor(entityId: string, instruction: string) {
    super(
      `AST interpreter: unsupported compiled instruction for ${entityId}: ${instruction}`,
    );
    this.name = "UnsupportedCompiledInstruction";
  }
}
