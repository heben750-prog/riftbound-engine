/**
 * IR instruction schema validation (Phase 2A.2.1, section 3).
 *
 * Every CompiledCardEffect MUST pass this validator before it can be
 * registered or executed. Validation is purely structural/value-based — it
 * cannot and does not reference any live game, so a compiled effect is valid
 * for every match (targets remain symbolic references).
 */
import {
  IR_SCHEMA_VERSION,
  isValidSlotName,
  type CompiledCardEffect,
  type IRInstruction,
  type TargetRef,
} from "./compiled-ir.js";
import type { IRValidationError as CompileError } from "./compiled-ir.js";

function err(code: string, message: string): CompileError {
  return { code: code as CompileError["code"], message };
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function isPositiveInteger(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0;
}

function validateTargetRef(ref: unknown, path: string, errors: CompileError[]): void {
  if (typeof ref !== "object" || ref === null) {
    errors.push(err("UNSUPPORTED_TARGET", `${path} must be an object`));
    return;
  }
  const kind = (ref as { kind?: unknown }).kind;
  if (kind === "self") return;
  if (kind === "selected") {
    const slot = (ref as { slot?: unknown }).slot;
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 0) {
      errors.push(err("UNSUPPORTED_TARGET", `${path}.slot must be a non-negative integer`));
    }
    return;
  }
  if (kind === "slot") {
    // C-3: a reference to an id bound earlier by `bindAs` (name must be a valid slot name).
    const name = (ref as { name?: unknown }).name;
    if (!isValidSlotName(name)) {
      errors.push(err("UNSUPPORTED_TARGET", `${path}.name must be a non-blank string and not a prototype key`));
    }
    return;
  }
  errors.push(err("UNSUPPORTED_TARGET", `${path}.kind "${String(kind)}" is not a valid TargetRef`));
}

/**
 * C-3: `bindAs`, when present, must be a valid slot name. An explicit
 * `bindAs: undefined` (own property) is rejected: absent and undefined differ.
 */
function validateBindAs(instr: unknown, path: string, errors: CompileError[]): void {
  if (!Object.hasOwn(instr as object, "bindAs")) return;
  if (!isValidSlotName((instr as { bindAs?: unknown }).bindAs)) {
    errors.push(err("UNSUPPORTED_TARGET", `${path}.bindAs must be a non-blank string and not a prototype key when present`));
  }
}

/** Validate a single instruction against the IR v1 schema. */
export function validateInstruction(instr: unknown, errors: CompileError[]): void {
  if (typeof instr !== "object" || instr === null) {
    errors.push(err("UNSUPPORTED_ACTION", "instruction must be an object"));
    return;
  }
  const op = (instr as { op?: unknown }).op;
  switch (op) {
    case "DRAW_CARDS": {
      const count = (instr as { count?: unknown }).count;
      const player = (instr as { player?: unknown }).player;
      if (!isPositiveInteger(count)) {
        errors.push(err("INVALID_AMOUNT", "DRAW_CARDS.count must be a positive integer"));
      }
      if (player !== "controller") {
        errors.push(err("UNSUPPORTED_ACTION", 'DRAW_CARDS.player must be "controller" in IR v1'));
      }
      validateBindAs(instr, "DRAW_CARDS", errors);
      return;
    }
    case "MODIFY_MIGHT": {
      const amount = (instr as { amount?: unknown }).amount;
      const duration = (instr as { duration?: unknown }).duration;
      if (typeof amount !== "number" || !Number.isInteger(amount) || amount === 0) {
        errors.push(err("INVALID_AMOUNT", "MODIFY_MIGHT.amount must be a non-zero integer"));
      }
      if (duration !== "untilEndOfTurn") {
        errors.push(err("UNSUPPORTED_DURATION", 'MODIFY_MIGHT.duration must be "untilEndOfTurn" in IR v1'));
      }
      validateTargetRef((instr as { target?: unknown }).target, "MODIFY_MIGHT.target", errors);
      validateBindAs(instr, "MODIFY_MIGHT", errors);
      return;
    }
    case "DEAL_DAMAGE": {
      const amount = (instr as { amount?: unknown }).amount;
      if (!isPositiveInteger(amount)) {
        errors.push(err("INVALID_AMOUNT", "DEAL_DAMAGE.amount must be a positive integer"));
      }
      validateTargetRef((instr as { target?: unknown }).target, "DEAL_DAMAGE.target", errors);
      validateBindAs(instr, "DEAL_DAMAGE", errors);
      return;
    }
    default:
      errors.push(err("UNSUPPORTED_ACTION", `unknown IR op "${String(op)}"`));
  }
}

export interface ValidationResult {
  ok: boolean;
  errors: CompileError[];
}

/** Validate a full CompiledCardEffect (header + every instruction). */
export function validateCompiledEffect(effect: unknown): ValidationResult {
  const errors: CompileError[] = [];
  if (typeof effect !== "object" || effect === null) {
    return { ok: false, errors: [err("EMPTY_EFFECT", "compiled effect must be an object")] };
  }
  const e = effect as Partial<CompiledCardEffect>;

  if (e.schemaVersion !== IR_SCHEMA_VERSION) {
    errors.push(
      err("UNSUPPORTED_ACTION", `schemaVersion must be ${IR_SCHEMA_VERSION}, got ${String(e.schemaVersion)}`),
    );
  }
  if (!isNonEmptyString(e.entityId)) errors.push(err("EMPTY_EFFECT", "entityId must be a non-empty string"));
  if (!isNonEmptyString(e.rulesRevisionId)) {
    errors.push(err("EMPTY_EFFECT", "rulesRevisionId must be a non-empty string"));
  }
  if (!isNonEmptyString(e.sourceText)) {
    errors.push(err("EMPTY_EFFECT", "sourceText must be a non-empty string (audit trace)"));
  }
  if (!Array.isArray(e.instructions) || e.instructions.length === 0) {
    errors.push(err("EMPTY_EFFECT", "instructions must be a non-empty array"));
  } else {
    for (const instr of e.instructions as unknown[]) validateInstruction(instr, errors);
  }

  return { ok: errors.length === 0, errors };
}

/** Type guard: returns the effect if valid, otherwise null. */
export function asValidCompiledEffect(effect: unknown): CompiledCardEffect | null {
  const result = validateCompiledEffect(effect);
  return result.ok ? (effect as CompiledCardEffect) : null;
}

export type { TargetRef, IRInstruction };
