/**
 * The pause marker shared by the discard choice (423.1.a) and the Lotus damage-order choice
 * (damage-order.ts). Kept in its own import-free module: `discard.ts` pulls in timing/combat,
 * and `effects.ts -> damage-order.ts -> discard.ts` closed an import cycle that read
 * `carddefs.ts::registry` before initialization (p0-1542-ref runtime test).
 */
export class DiscardPauseSignal extends Error {
  constructor() {
    super("discard: resolution paused for a discard choice (423.1.a)");
    this.name = "DiscardPauseSignal";
  }
}
