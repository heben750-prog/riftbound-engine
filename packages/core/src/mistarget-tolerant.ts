/**
 * N10 C-lite — spell-level opt-in for the 359.3.e.5 all-targets-illegal guard.
 *
 * Membership here means ONE thing only: the spell's handler has been checked to ignore the
 * `MISTARGETED_TARGET` sentinel PER INSTRUCTION (each instruction that involves the illegal
 * target is ignored; instructions that do not involve it still execute). When the guard in
 * `timing.ts` sees a marked spell whose targets are ALL mistargeted, it does not skip the
 * whole item; it dispatches to the handler, which must then do exactly that.
 *
 * This is a TRUST DECLARATION by the engine maintainers, not a rule exemption:
 *   - It is NOT a claim that the card is rule-correct for every mistarget shape.
 *   - Linked / "if you do" instructions MUST NOT be added: a sentinel that gates a later
 *     instruction would make that later instruction run on the wrong premise.
 *   - Partially mistargeted multi-target sets are still rejected (UnsupportedCard) regardless
 *     of membership; per-target masking is not implemented.
 *   - `CardDefinition`, `ruleBasis` and `definitionHash` are NOT changed by membership.
 *
 * Keys are real canonical entityIds (see canonical-entity-ids.ts).
 */
export const MISTARGET_TOLERANT_SPELLS: ReadonlySet<string> = new Set<string>([
  // Discipline (ogn-058-298): buff instruction (+2 [M]) and independent "Draw 1" instruction.
  // Handler: cards-real.ts `Discipline.resolve` — buff gated on isBoardUnit; draw unconditional.
  "Discipline::Spell",
]);
