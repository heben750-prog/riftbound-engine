/**
 * Late-bound declarative-effect registration hooks.
 *
 * `carddefs.ts` and `activated.ts` must validate declared `effects` at
 * registration, but the validator and the interpreter (`card-effects-spec.ts`)
 * pull in most of the engine. A static import from either file would close an
 * import cycle that runs card modules' top-level registration while `carddefs`
 * is still initialising (TDZ on `registry`). So the validator is installed here
 * by `card-effects-spec.ts` when it loads, and the two registries call it through
 * this module, which imports nothing at runtime.
 *
 * Only registrations that actually carry `effects` need the hooks; a missing
 * install is therefore a loud error at the first such registration, never a
 * silently unvalidated declaration.
 */
import type { CardDefinition, TriggeredAbilityDefinition } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";

export interface EffectDeclarationHooks {
  assertCardEffects(def: CardDefinition): void;
  materializeTriggeredEffects(entityId: string, index: number, ability: TriggeredAbilityDefinition): TriggeredAbilityDefinition;
  materializeActivatedEffects(entityId: string, index: number, ability: ActivatedAbilitySpec): ActivatedAbilitySpec;
}

let installed: EffectDeclarationHooks | undefined;

/** Called once by card-effects-spec.ts at module load. */
export function installEffectDeclarationHooks(hooks: EffectDeclarationHooks): void {
  installed = hooks;
}

/** The installed hooks; throws when a declarative registration arrives before card-effects-spec loaded. */
export function effectDeclarationHooks(): EffectDeclarationHooks {
  if (installed === undefined) {
    throw new Error(
      "declarative effects registered before card-effects-spec.ts was loaded — import it (or declarativeCard) first",
    );
  }
  return installed;
}
