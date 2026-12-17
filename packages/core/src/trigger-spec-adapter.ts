/**
 * SpecV2 → TriggeredAbilityDefinition adapter (trigger-spec-adapter.ts).
 *
 * Materializes one `TriggerSpecV2` (spec-v2.ts) into the engine's
 * `TriggeredAbilityDefinition` (carddefs.ts). The effect list is handed to the
 * existing `validateEffectSpecs` / `materializeTriggeredEffects` path, so the
 * resolution machinery is the same one hand-declared cards use.
 *
 * RULE BASIS (Core Rules 2026-10-09 lock)
 *  - 383.1     the Condition is "when" + a game event (only the shapes the trigger
 *              engine evaluates are accepted; anything else is refused, not skipped).
 *  - 383.2.a   "The Nth time … in a turn" — the engine counts Moves only.
 *  - 403.1     "you may" is a boolean choice made during finalization.
 *  - 808.1     [Deathknell] is a keyword. It is NOT inferred from `event: "died"`;
 *              only an explicit `keyword: "deathknell"` (validated in spec-v2.ts,
 *              `died` only) is passed through to TriggeredAbilityDefinition.keyword.
 */
import type { TriggeredAbilityDefinition } from "./carddefs.js";
import { materializeTriggeredEffects } from "./card-effects-spec.js";
import { validateEffectSpecs } from "./card-effects-spec.js";
import { UnsupportedRule } from "./effects.js";
import { validateTriggerSpec, type SpecV2Error, type TriggerSpecV2 } from "./spec-v2.js";

/**
 * Event shapes a card-sourced Triggered Ability may name. Mirrors
 * `TriggeredAbilityDefinition["when"]` minus the Battlefield-only shapes
 * (held / conquered / defend, 473.2 / B4), which a card spec cannot declare.
 */
const CARD_TRIGGER_EVENTS: ReadonlySet<string> = new Set([
  "played",
  "moved",
  "movedToBattlefield",
  "attacked",
  "beginningPhase",
  "died",
  "becameReady",
  "becameExhausted",
  "becameStunned",
]);

/**
 * Turn an accepted TriggerSpecV2 into a TriggeredAbilityDefinition. Throws
 * `UnsupportedRule` for an unimplemented event or Nth-time use, and a plain
 * `Error` for a structurally invalid spec. Never mutates the input.
 */
export function materializeTriggerSpec(
  entityId: string,
  index: number,
  spec: TriggerSpecV2,
): TriggeredAbilityDefinition {
  const where = `${entityId}.triggeredAbilities[${index}]`;
  const errors: SpecV2Error[] = [];
  validateTriggerSpec(spec, where, errors);
  if (errors.length > 0) {
    const first = errors[0]!;
    throw new Error(`registerCard: invalid ${first.path} for ${entityId}: ${first.message} (${first.code})`);
  }
  if (!CARD_TRIGGER_EVENTS.has(spec.event)) {
    throw new UnsupportedRule("383.1", `${where}: event "${spec.event}" is not an implemented trigger shape`);
  }
  if (spec.nthTimeThisTurn !== undefined && spec.event !== "moved") {
    throw new UnsupportedRule("383.2.a", `${where}: "nthTimeThisTurn" is only supported with event "moved"`);
  }
  validateEffectSpecs(where, spec.effects, "triggered");

  const ability: TriggeredAbilityDefinition = {
    when: spec.event as TriggeredAbilityDefinition["when"],
    ruleBasis: `core-20261009: 383.1 trigger spec ${where} (${spec.event})`,
    effects: spec.effects,
    ...(spec.subject !== undefined ? { subject: spec.subject } : {}),
    ...(spec.optional !== undefined ? { optional: spec.optional } : {}),
    ...(spec.nthTimeThisTurn !== undefined ? { nthTimeThisTurn: spec.nthTimeThisTurn } : {}),
    ...(spec.keyword === "deathknell" ? { keyword: "deathknell" as const } : {}),
  };
  // The ability keeps its `effects` next to the engine-generated resolve: `effects`
  // is part of definitionHash / bindingId (compiled-execution.ts definitionData), so
  // a changed effect parameter is a changed execution binding. The generated resolve
  // is bound to these very effects, so registration's re-run of
  // materializeTriggeredEffects (carddefs.ts registerDefinition) returns it as is.
  return materializeTriggeredEffects(entityId, index, ability);
}
