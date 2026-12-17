/**
 * Mechanic implementation registry — the single source of truth for which
 * rule mechanics the engine actually implements (Phase 2 vertical slice).
 *
 * Coverage is DERIVED from this set at generation time
 * (scripts/generate-coverage.mjs): a card can only be marked fully supported
 * when every `requires` tag on its CardDefinition is in this set AND the card
 * has passing dedicated tests. The mechanics.test.ts suite enforces the
 * invariant "every registered definition's requires ⊆ IMPLEMENTED_MECHANICS",
 * so adding a card with an unimplemented dependency fails CI instead of
 * silently inflating support numbers.
 *
 * Tag → implementing engine code (kept here as documentation; the tests are
 * the executable proof):
 *  - targeting       actions.ts getSpellPlayActions/enumerateValidTargetSets,
 *                    validatePlaySpellAction (355.8-355.13)
 *  - damage          effects.ts dealDamageEffect + cleanup 323.4 lethal kills
 *  - kill            effects.ts killBoardCard / destroyUnitEffect — the single
 *                    unconditional death exit (428: owner's Trash; 442 death
 *                    replacement window). Distinct from lethal damage.
 *  - repeat          timing.ts resolveNewestFinalized double execution (820)
 *  - power-payment   resources.ts payPower / actions.ts canAffordCost (163.2)
 *  - showdown-timing timing.ts openShowdown/passFocus/closeShowdown (341-348)
 *  - buff            effects.ts modifyMightEffect + combat.ts effectiveMight (143.2) // RULE-DELETED-IN-1.5: 待语义复核
 *  - turn-expiration turn.ts expireThisTurnBuffs (317.2.c)
 *  - draw            burnout.ts drawWithBurnOut (315.4-style, 431 Burn Out)
 *  - burnout         burnout.ts drawWithBurnOut loss path (431)
 *  - burn            burn.ts burnCards — [Burn N] = mill N (432.1-431.3); // RULE-DELETED-IN-1.5: 待语义复核
 *                    a short deck delegates to burnout.ts drawWithBurnOut
 *  - temporary-modifier  effects.ts modifyMight + expireModifiers (143.2.c structured)
 *  - permanent-modifier  permanent-modifier.ts::permanentMightBonus — static,
 *                    continuously-applied "have +N [M]" with NO "this turn"
 *                    duration. Derived from the Board on every
 *                    effectiveMight() call; never stored in GameState, so it
 *                    disappears when its source leaves the Board. Consumers:
 *                    Garen Commander / Trusty Ramhound (cards-permanent-modifier.ts).
 *  - continuous-effect  live characteristics are re-read from the current
 *                    Board/state (effects.ts::effectiveMight, hasKeyword and
 *                    grantedKeywordInstances), including current registered
 *                    static Might clauses, conditional keyword grants and
 *                    Battlefield auras. This admits only those implemented
 *                    shapes; it is not a general arbitrary-effect framework.
 *  - sequential-instructions  effects.ts resolveInstructions (158.1 ordered execution)
 *  - reaction        actions.ts closed-state play + timing.ts FEPR (159.2.b, 338.1.a.2)
 *  - forced-move     effects.ts moveUnitByEffect (effect-driven, not Standard Move 144)
 *  - multi-target    carddefs.ts multi-group TargetSpec + actions.ts enumeration
 *  - fight            effects.ts fight (spell-driven 1v1, not Combat Showdown 465/466)
 *  - counter          effects.ts counterChainItem + timing.ts 426.1.a clearing
 *  - gear-attach      gear.ts attachCardToUnit/detachCard/killGear/recallUnitToBase
 *                     + actions.ts playCard(Gear) [Quick-Draw] attach (434/435/454/
 *                     818.2/819.1.d/457.1). This is the attach/detach PRIMITIVE // RULE-DELETED-IN-1.5: 待语义复核
 *                     and the PLAY-TIME attach; it is NOT the active Equip action.
 *  - equip-attach     the ACTIVE Equip ability (818.1.c.2 "[Cost]: Attach this
 *                     gear to a unit you control"): actions.ts
 *                     validateEquipGearAction/applyEquipGear/getEquipGearActions
 *                     (pay gear.equipCost, then attachCardToUnit, incl. the
 *                     435.1.f re-attach migration) and the [Weaponmaster]
 *                     Equip choice (chooseWeaponmasterEquip with
 *                     weaponmasterEquipCostFor). Distinct from gear-attach:
 *                     a spell that only kills/returns Gear uses gear-attach.
 *  - triggered-ability triggers.ts collectTriggeredAbilities / finalizeTrigger /
 *                     autoFinalizeTriggers + timing.resolveNewestFinalized
 *                     (398-406 place on Chain, 340.1 resolution; 471.2/473.2
 *                     'held' event producer in scoring.ts + turn.ts)
 *  - return-to-hand  effects.ts moveCardToZone(state, card, "hand") — the ONE
 *                     zone-move primitive (107.6.f / 056.2 owner routing, // RULE-LEGACY-1.1
 *                     124 new-object reset, 435 detach). Card handlers never
 *                     write zone fields or push to a hand themselves.
 *  - channel-rune    resources.ts channelRunes (431.1/431.3), including the
 *                     "channel N rune(s) exhausted" stipulation (431.2 /
 *                     431.2.a: the runes ENTER exhausted instead of ready).
 *  - ready           effects.ts readyUnit — the single "ready one Unit"
 *                     primitive (416.1/416.1.b/415.1.c/416.2/416.3.b; already // RULE-DELETED-IN-1.5: 待语义复核
 *                     ready = NO-OP). Scope: Units on the board only. It does
 *                     NOT implement "enters ready" entry-state modifiers,
 *                     token creation, rune/gear/legend readies, or the Awakening
 *                     Phase (turn.ts readyAllUnits) — those stay separate.
 *  - assault         effects.ts assaultValue/effectiveMight/isAttacker +
 *                    grantAssault (807.1.c/807.1.d/807.2/807.3) — ONE Might
 *                    computation; granted Assault reuses TemporaryModifier.
 *                    Printed values arrive through CardLookup; the formal
 *                    provider (@riftbound/card-data buildCardLookup) preserves
 *                    the parameter ("Assault 2"), never the folded census form.
 *  - for-each        counts.ts read-only count expressions used by resolve
 *                    handlers (359.3.d/359.3.e.2, 355.5.a). No state field.
 *  - ambush          ambush.ts permission/reaction-window primitives
 *                    (822.1.b/822.1.d/822.3) wired into actions.ts play actions
 *                    and timing settle (Round 26 completion).
 *  - hidden          hidden.ts hide/reveal/control-cleanup primitives
 *                    (811.1.a-e, 106.4.b-c) wired into actions.ts hideCard, // RULE-LEGACY-1.1
 *                    targetability and combat (Rounds 22-24 closure).
 *  - stun            stun.ts stunUnit/isStunned (424.1), combat.ts zero-Might
 *                    while Stunned and turn.ts end-of-turn clear (Round 18,
 *                    audited Round 24).
 */
export const IMPLEMENTED_MECHANICS: ReadonlySet<string> = new Set([
  // R85: Bone Skewer's forced play (actions.ts::forcePlayUnitFromHand) + Stun.
  "forced-play",

  // ogn-176-298) — actions.ts::canPlayUnitToBattlefield grants the location
  // (355.2.b); an open Battlefield is one with no Units and no controller.
  "play-location",

  // validated in flow.ts, finalized via applyFlowPlay, and resolved by the
  // ordinary FEPR path in timing.ts. actions.ts applies delayed Banishment
  // after the shared resolver returns; Onslaught records the remaining
  // trash-trigger observation window in supportNotes.
  "flow",
  // Round 59 WP-A: conditional entry/cost (383.2.a.1 conditional trigger,
  // 356.1 conditional cost). Implemented by CardDefinition.entersReadyIf and
  // ConditionalCostReduction (costReductionIf, actions.ts
  // conditionalCostReductionFor); consumers Vayne - Hunter / Keeper of Law.
  "conditional",
  "targeting",
  // Jae Medarda (4e3e8d3b99a02b7470ce3d1f301952efe373bedd) and Spirit Wheel
  // (f7779bc296d0afe3b5454829caffcbaaceeeb46a) use emitChosenEvents and the
  // shared chosen-event matcher in triggers.ts (355.7 / 383.2). Admit the
  // tag their executable definitions already require; keep admission strict.
  "chosen",
  "damage",
  "kill",
  "repeat",
  "power-payment",
  "showdown-timing",
  "buff",
  // Round 21 Stream B: the Empowered STATUS (442.1.a binary state, 442.2
  // Board-only, 442.1.b/441.1.c no re-Empower) and Disempower (442). The // RULE-DELETED-IN-1.5: 待语义复核
  // Might-based `[Empowered][>]` dependent clause (828.1) is implemented by
  // empower.ts (one whileOnBoard modifier). This tag does NOT implement the
  // independent "Empower [Cost]" ACTIVATED keyword (827) — that stays under
  // "empower-vendetta" in UNSUPPORTED_MECHANICS, and no card is unlocked by
  // this primitive alone.
  "empowered",
  "turn-expiration",
  "draw",
  "burnout",
  "temporary-modifier",
  // Round 54 WP-B: static/permanent Might modifiers ("have +N [M]" without
  // "this turn"). permanent-modifier.ts::permanentMightBonus is a pure,
  // read-only derivation from the Board, called once from effectiveMight();
  // no GameState field is added. The tag contrasts with temporary-modifier:
  // "this turn" wording stays temporary and is stored on the object.
  "permanent-modifier",
  // Round 59 WP-C: rule 652.2.c says continuous effects cease immediately when
  // a Battlefield providing them is removed. Current consumers use
  // live derived reads (effectiveMight / hasKeyword), so source or condition
  // changes are reflected on the next read without stored activation state.
  "continuous-effect",
  "negative-modifier",
  "sequential-instructions",
  // R85 — persistent facedown-view permission: facedown-view.ts opens a
  // viewer-scoped, turn-scoped grant (stored on the VIEWER's own PlayerState as
  // `players[viewerId].facedownViewGrants`; no GameState top-level field) that
  // widens ONE player's observation of an opponent's facedown cards, expires
  // at 317.2.c, and never grants selection/movement (425.4). First consumer:
  // Scuttle Crab (cards-look-hand.ts). 129.4 / 811.6.a / 317.2.c.
  "persistent-permission",
  // 813.1.b / 813.1.c.1 / 813.2: admission for the printed [Reaction] timing
  // permission — spells, and (Round 40) a Unit's printed [Reaction] play
  // timing implemented in reaction-unit.ts. This set is a REGISTRATION gate,
  // not a completeness claim: Gear Quick-Draw Reaction (a Gear gaining
  // [Reaction] when played) and Activated-Ability Reaction (813.1.c.2) are
  // still unimplemented, so the MECHANISM-level status stays PARTIAL.
  // R74/T9 — LEDGER CORRECTION（R73 审计确认）：本机制是 **PARTIAL**，不是 COMPLETE。
  // 已实现：手牌/关闭态的 Reaction 打出窗口（159.2.b / 338）、Quick-Draw 的 Reaction 入口。
  // R84 切片：813.1.c.2「激活能力 Reaction」的第一片已落地——ActivatedAbilitySpec.reactionTimed
  // ＋ actions.ts::activatedTimingError（枚举与校验共用的唯一判定点）＋ Honeyfruit 消费者，
  // 测试 packages/core/tests/mech-reaction-activated.test.ts。
  // 仍未实现：Showdown 中激活能力的合法性（显式 UnsupportedRule 347.1，不静默放行）。
  // 准入保留（已实现的切片真实且有测试），但台账不得再记 COMPLETE。
  "reaction",
  "forced-move",
  "multi-target",
  "fight",
  "default-timing",
  "deal-action",
  "counter",
  "chain-target",
  "gear-attach",
  // Round 59 WP-B: the ACTIVE Equip ability's attach (818.1.c.2) — pay the
  // printed Equip cost, then attach the Gear to a Unit you control (434). The
  // path lives in actions.ts::validateEquipGearAction/applyEquipGear/
  // getEquipGearActions, including re-equipping an already-attached Gear to a
  // NEW Unit (435.1.f detaches from the old bearer; 435.1.g makes the current
  // bearer a no-op and is therefore not offered). The same cost hook
  // (equipCostFor) and attach primitive also drive the [Weaponmaster] Equip
  // choice (chooseWeaponmasterEquip). Real consumers: 13 registered Equipment
  // definitions and the 5 [Weaponmaster] Units. `gear-attach` remains the
  // general attach/detach PRIMITIVE plus the play-time [Quick-Draw] attach
  // (819.1.d/818.2), so cards that merely kill/return Gear keep gear-attach
  // only — the two tags are deliberately not aliases.
  "equip-attach",
  // 382-388 / 398-406: the triggered-ability framework is wired (triggers.ts).
  // Moved unsupported → implemented by batch L1, the first REAL card to depend
  // on it (Shen, Scourge of Shadows — a `held` Score trigger, rules 471.2 /
  // 473.2.b / 383.4.d). The engine detects Conditions, queues Pending entries,
  // finalizes choice-free abilities onto the Chain and resolves them through
  // the ordinary FEPR machinery; registered definitions may now declare it.
  "triggered-ability",
  // L2.1 Score primitive: scoring.ts `gainPoints` implements effect-driven
  // "you score N point" (rules 471.1 / 471.1.a.1). Vocabulary mirrors the // RULE-DELETED-IN-1.5: 待语义复核
  // analysis-side primitive `score-modification`.
  "score-modification",
  // Unleashed [Hunt N] keyword: "When I conquer or hold, gain N XP." The XP
  // counter (PlayerState.xp) and its single primitive addXpEffect (effects.ts)
  // already existed and were tested; Hunt only consumes them through Score
  // TriggeredAbilities (cards-hunt.ts: Voracious Gromp, Herald of Spring).
  "xp",
  // Phase 2 return-to-hand batch: the movement primitive (moveCardToZone) and
  // the Rune channel primitive (channelRunes) were already implemented and
  // tested in Phase 1/earlier batches. These tags declare that the tested
  // runtime paths exist — they unlock NONE of the blocked cards whose text
  // needs a trash source or a different destination.
  "return-to-hand",
  "channel-rune",
  // Ready-one-unit primitive (effects.ts readyUnit). Declares the tested
  // runtime path only; it unlocks NO card on its own because "ready a unit"
  // is rarely the whole printed effect (entry-ready, tokens, runes, gear and
  // conditions are separate gaps).
  "ready",
  // BB-REPAIR-1 / 3a6da644: ready an on-board Gear (416.1, 416.1.b / 415.1.c
  // idempotent on Ready Gear, 435.4 attached Gear). Engine path:
  // effects.ts::readyGear (sibling of readyUnit; UnsupportedRule for a Unit,
  // explicit error off-board). Tests: tests/jayce-prereq-ready-gear.test.ts.
  // Declares the tested runtime path only; first consumer is Jayce, Defender
  // of Tomorrow (cards-jayce-defender-of-tomorrow.ts `requires`).
  "ready-gear",
  // BB-REPAIR-1 / d19c1b08: unit-level "can't move this turn" restriction
  // (317.2.c expiry). Engine path: CardInstance.cannotMoveThisTurn set by the
  // effect, read by BOTH move enumeration and move validation
  // (actions.ts::unitCannotMoveThisTurn), cleared at end-of-turn cleanup
  // (turn.ts::clearCannotMoveThisTurn). Tests: tests/vex-apathetic.test.ts.
  // First consumer: Vex, Apathetic. Hunker Down (cards-rad.ts) still lists it
  // as a supportNote (its clause is not wired) and is NOT unlocked by this tag.
  "cannot-move-this-turn",
  // Round 20 Stream A / Round 29 Stream B: token creation (tokens.ts
  // createUnitToken/createGearToken/createToken/createTokens + TOKEN_SPECS /
  // TOKEN_CREATION_SPECS). 440.1/440.2 place the token directly in the named
  // zone (Base or a Battlefield; 450 Contested); 182/183/185.2.b set // RULE-DELETED-IN-1.5: 待语义复核
  // controller/owner/Might and allow an explicit owner!=controller; 184.1
  // entry state; 186.1 non-Board cease is enforced by cleanup.ts's sweep.
  // Declares the tested runtime path only — token varieties are a declarative
  // table, not card definitions, so this tag unlocks no card by itself.
  "shield",
  "token-create",
  // Round 47 Stream B: a printed NON-discard additional cost. Engine path:
  // carddefs.AdditionalCostSpec → actions.ts::openPlayAdditionalCost (pause in
  // GameState.pendingPlay, kind "exhaust-unit") → additional-cost.ts
  // canPayExhaustUnit / payExhaustUnit → ChainItem.paidAdditionalCost → the
  // card's "if you do / otherwise" branch. Real consumer: Meditation
  // (ogn-048-298, "you may exhaust a friendly unit. If you do, draw 2.
  // Otherwise, draw 1."). The sacrifice form has no card in the pool, so this
  // tag does NOT claim it.
  "additional-cost",
  // Round 46 Stream A: discard paid as an ADDITIONAL COST of playing a card
  // (distinct from the effect-driven discard on the 44-mechanism ledger, which
  // stays PARTIAL). Engine path: carddefs.CostSpec.discardCost →
  // actions.ts applyPlayUnit/applyPlaySpell pause → discard.ts
  // beginDiscardCost/completeDiscardCost/declineDiscardCost →
  // GameState.pendingPlay replay. Real consumers: Brazen Buccaneer
  // (ogn-002-298, "you may discard 1 … reduce my cost by [2]") and Zed, From
  // the Shadows (ven-023-166, "if you paid" → Shadow Clone token).
  "discard-cost",
  // Round 27 Stream B: controlled admission correction. Ambush / Hidden /
  // Stun all have their real production paths from Rounds 18-26, so keeping
  // them in UNSUPPORTED_MECHANICS was a metadata lie (the engine admits them,
  // the registry denied them). Evidence:
  //  - ambush: ambush.ts (822.1.b/822.1.d permission + 822.3 revalidation)
  //    called by actions.ts getPlayCardActions/applyPlayCard; Round 26 tests.
  //  - hidden: hidden.ts (811.1.a-e hide/reveal, 106.4.b-c cleanup) called by // RULE-LEGACY-1.1
  //    actions.ts hideCard/targeting and combat.ts; Round 22-24 tests.
  //  - stun: stun.ts stunUnit/isStunned (424.1), consumed by combat.ts
  //    (Stunned Units contribute 0 Might) and turn.ts (end-of-turn clear).
  // No registered card DECLARES these tags in `requires` yet, so this changes
  // no existing card's supportNotes/fully status (see round27-b-admission).
  "ambush",
  "hidden",
  "stun",
  // Deflect (809.1) is implemented by deflect.ts and wired into play-time
  // targeting/payment in actions.ts. This admits the analysis primitive only;
  // printed-card completeness remains independently gated by supportNotes.
  "deflect",
  // Quick-Draw (819.1.b/c/d, 819.2) is implemented by quick-draw.ts in both
  // windows (Round 41) and wired into actions.ts. This admits the analysis
  // primitive only; per-card completeness stays gated by supportNotes.
  "quick-draw",
  "prevent-damage",
  // Battlefield Location choice (rule 355.10.d: "…at a battlefield"). The play
  // action carries ChainItem.battlefieldChoice (never targetInstanceIds) and
  // validatePlaySpellAction/enumerateChoiceVariants (actions.ts) enforce the
  // choice. Firestorm is the first card to declare it.
  "battlefield-choice",
  // 807: Assault is a Passive Ability keyword: "While I am an attacker, I
  // have +X [M]." Single computation point: effects.ts effectiveMight()
  // sums printed + granted Assault Values via assaultValue() only while
  // isAttacker() (BattlefieldState.attackerId). Grants use grantAssault().
  "assault",
  // "For each X" scaling. A count expression evaluated when its instruction
  // resolves (359.3.d / 359.3.e.2); it is NOT a stored GameState field and
  // never a Choice (355.5.a). Helpers live in counts.ts.
  "for-each",
  // Round 49 WP-B: the Banish ACTION (428.1/428.2) as one zone move into the
  // owner's Banishment (108.6.a/b), with the shared 124.1/124.2 reset and the
  // 436.4.b Attached-Gear detach. Engine path: effects.ts::moveCardToZone
  // (destination "banishment") ← cards-banish.ts::WindAndGhosts. Real consumer:
  // Wind and Ghosts (ven-106-166, "If it has 3 Might or less, banish it.
  // Otherwise, return it to its owner's hand."). This tag admits the action
  // only; banish-TRIGGERED abilities (Master of Shadows) and banish
  // REPLACEMENT effects ("if it would go to trash, banish it instead") stay
  // out of scope, so the MECHANISM-level status remains PARTIAL.
  // R74/T9 — LEDGER CORRECTION（R73 审计确认）：本机制是 **PARTIAL**，不是 COMPLETE。
  // 已实现：moveCardToZone → banishment 这条区域移动，以及「被放逐」的静态结果。
  // 未实现：banish-triggered（Master of Shadows 一类「当我被放逐」）与 banish-replacement；
  // 两者在注册表注释里自述仍是 PARTIAL，却没有任何一处登记缺口。
  // R84 — LEDGER (2026-11-01): banish is PARTIAL and its gap is now RECORDED.
  //   IMPLEMENTED: (a) the banish ACTION — one owner-routed zone move
  //     (428.1/428.2 → 108.6.a/b, 124.1/124.2 reset, 436.4.b detach) through
  //     effects.ts::moveCardToZone, the single entry point every path uses
  //     (cards-banish.ts, tokens.ts Shadow Clone, flow.ts delayed banish);
  //   (b) banish-TRIGGERED abilities — moveCardToZone writes one
  //     `BanishRecord` snapshot into GameState.banishEvents BEFORE the 124
  //     reset, triggers.ts drains it into a `banished` TriggerEvent and matches
  //     a source-self "When this is banished" condition (383.1.b / 383.2.c /
  //     383.3.a). Real consumers: none registered yet, so this path is
  //     exercised by tests only (NO_CONSUMER).
  //   NOT IMPLEMENTED, and explicitly BLOCKED rather than pending:
  //     banish-REPLACEMENT ("if it would go to Trash, banish it instead").
  //     PendingEvent models only the kill replacement and has no
  //     trashDestination, and the 442 ordering between a banish replacement and
  //     a death replacement is undefined — implementing it would mean

  //     stays PARTIAL, never COMPLETE.
  "banish",
  // Round 51 WP-B: [Vision] (rule 817.1.b) — the keyword IS "When this is
  // played, predict." The trigger point is the permanent entering the board
  // (`played` TriggerEvent, 383.4.a/383.4.a.2); the effect is the existing
  // Predict primitive (predict.ts, 437.1/436.1.a/437.2/436.4). Each Vision // RULE-DELETED-IN-1.5: 待语义复核
  // instance triggers and chooses separately (817.2/817.2.a), and no Recycle
  // leaves the card on top (817.2.b). Real consumers: cards-vision.ts
  // (Mystic Poro, Divining Shells). This tag admits the keyword path only —
  // static "units have [Vision]" grants (Gemcraft Seer / Forecaster) and
  // Vision cards with other unimplemented clauses stay unregistered and are
  // itemised in VISION_CONSUMERS.
  "vision",
  // Round 54 WP-C: Legion tracks non-token cards played during the current turn.
  "legion",
  // R85 play-from-trash: `playFromTrash` action (play-from-trash.ts) — the
  // [Legion] alternate play source from Trash (135.2.e.7.a); Undying Legion.
  "play-source-zone-trash",
  // P3 play-from-non-hand family: `play-from-zone.ts::playUnitFromZone` — a Unit is played by an
  // effect from Trash / Banishment (or hand) to base or a chosen battlefield, with the printed
  // cost waived in whole ("ignoring its cost", 356.1) or in Energy only ("ignoring its Energy cost").
  // Consumers: The Harrowing, Soulgorger, Flame Chompers, Portal Rescue, Thrill of the Hunt,
  // Temporal Breach (cards-prod-nh.ts).
  "play-from-zone",
  // Round 57 WP-B: `reveal` — hand-only closure. `look-hand.ts` owns the
  // public Reveal (425.1/425.3.a) snapshot, privacy projection and the
  // end-with-effect teardown; consumers are the five registered hand-Reveal
  // cards plus Bone Skewer / Scuttle Crab. Deck Reveal and facedown Reveal are
  // NOT represented by this tag (deck needs a new reveal state; facedown is a
  // different 422.4 state change). See R84 reveal design.
  "reveal",
  // Round 52 WP-B: `look-deck` — "look at the top N cards of your Main Deck",
  // then TAKE 0..N (hand/trash) and/or put the untouched part back in a stated
  // order. Engine path: cards-look-deck.ts::lookDeck (partition validation +
  // one mutation), consumers Double Trouble / Fate Weaver. This is NOT
  // `predict` (436): Predict looks at ONE card and may Recycle it, and its
  // N-card form is still a Predict ("Recycle any of them, put the rest back in
  // any order"), owned by predict.ts. look-deck never calls predict(), never
  // writes predictRecords, and adds the take-into-hand / rest-into-trash
  // outcomes Predict has no shape for. The shared pending-look SLOT is reused
  // (predictChoice) because it is the only replayable pause; the semantics are
  // look-deck's own. Scope: pure take/recycle/reorder look-deck; the
  // banish-and-play and mandatory-take printings stay unregistered (see
  // LOOK_DECK_CONSUMERS).
  "look-deck",
  // Round 52 WP-D: Daisy!'s Energy cost reads distinct friendly Board Unit
  // tags at play time; the reduction is pure and stored in no game state.
  "cost-modification",
  // Round 53 WP-B: battlefield CONTROL is a derived predicate over
  // BattlefieldState.controllerId (battlefield-control.ts), consumed by two
  // real entry/cost hooks: `entersReadyIf` in actions.ts::applyPlayUnit
  // (Vayne Hunter) and `costReductionIf` in actions.ts::unitPlayCostFor
  // (Keeper of Law). No new GameState/PlayerState field is introduced.
  "battlefield-control",
  // Round 55 WP-B: `deck-manipulation` — top/bottom Main Deck order. Engine
  // path: deck-manipulation.ts::reorderTopOfDeck (validated one-splice reorder
  // of the current top window) and placeCardOnDeck (owner-routed move into a
  // Main Deck top/bottom with the 124.1 reset and 436.4.b detach). Real
  // consumer: cards-deck-manipulation.ts::KeepersVerdict (unl-204-219, "its
  // owner places it on the top or bottom of their Main Deck"). The owner's
  // choice is now a real `choosePredict` action (placement top|bottom) and is
  // opened by the card's `onPlay` hook while the spell is on the Chain; the
  // engine never picks for the owner. No GameState/PlayerState field is added.
  // Taking cards from the top stays `look-deck`'s job.
  // R84 — LEDGER CORRECTION: the R74/T9 partial defect (no legal answer / no
  // automatic question) is fixed by the placement Action + onPlay hook; this
  // mechanism is COMPLETE, not PARTIAL.
  "deck-manipulation",
  // Round 58 WP-B: [Burn N] — "Put the top N cards of your Main Deck into your
  // trash" (432.1-431.3). `burn.ts::burnCards` is a MILL, never damage, and a // RULE-DELETED-IN-1.5: 待语义复核
  // short deck delegates to the existing `burnout.ts::drawWithBurnOut` Burn
  // Out sequence (431.2) instead of duplicating it. Real consumer: Kennen, // RULE-DELETED-IN-1.5: 待语义复核
  // Storm of Shuriken (ven-113-166).
  "burn",
  // Round 58 WP-C + Round 71: Add Energy/Power into the Rune Pool
  // (166.1, 168; 430.1-430.5 — renumbered 431.1-431.4 in the 2026-10-09 rules).
  // Implemented paths, all with behavior tests:
  //   ① pool mutations (effects.ts::addEnergyEffect / addPowerEffect);
  //   ② 429.2/431.2: an activated Add ability finalizes AND resolves inside the // RULE-DELETED-IN-1.5: 待语义复核
  //      activation (no Chain item, Priority/Focus never pass) — Gold token
  //      187.5, costKillSource+costExhaust;
  //   ③ 430.3/431.3 — R71: an Add ability printed with [Reaction] may be
  //      activated DURING a cost payment. `add-reaction.ts` + the
  //      `addReactions` field on playCard/activateAbility/equipGear implement
  //      the window; the ongoing payment step is paused and nobody gains
  //      Priority (431.2.a), matched by executing the declared adds atomically
  //      before the payer's own cost. Real consumer: the same Gold token
  //      (registered, printed "[Reaction] — [Add] [A]").
  //      Tests: packages/core/tests/round71-add-reaction-429-3.test.ts.
  // NOT claimed: triggered Add abilities resolving immediately (431.2) — no
  // registered card exercises it, so it is neither built nor asserted.
  "add-resource",
  // Round 58: [Hunt N] — "When I conquer or hold, gain N XP." Implemented in
  // cards-hunt.ts (conquer/hold triggers + xp); real consumers Voracious Gromp
  // (unl-100-219) and Herald of Spring (unl-034-219).
  "hunt",
  // Round 43 WP-C / Round 60 WP-A: the activated-ability Exhaust cost
  // (416.1.b/416.2 — exhaust a friendly Unit as part of an activated ability).
  // Engine path: activated.ts ActivatedAbilitySpec fields `costExhaust` (self-
  // exhaust) and `costExhaustUnit: { scope: "friendly" }` (exhaust a chosen
  // friendly Unit); actions.ts validates and applies via applyActivatedAbility.
  // Real consumer: Forgotten Signpost (unl-045-219, activated "exhaust a
  // friendly unit to move this Gear"). NOTE: the play-time additional-cost path
  // in additional-cost.ts (pendingPlay.kind "exhaust-unit" — Meditation
  // ogn-048-298) is a DIFFERENT seam and stays on "additional-cost" only.
  "exhaust",
  // Round 43 / Round 46 / Round 60 WP-A: the general discard primitive —
  // moving a card from a player's hand to their Trash (423.2.a / 422.3). // RULE-DELETED-IN-1.5: 待语义复核
  // Engine path: discard.ts beginDiscardCost / completeDiscardCost /
  // declineDiscardCost, paused via GameState.pendingPlay and replayed through
  // ChainItem.paidDiscardCost. Distinct from "discard-cost" (the optional-
  // additional-cost PLAY MODEL declared on CardDefinition.cost); this tag
  // attributes the underlying zone-move primitive. Real consumers: Brazen
  // Buccaneer (ogn-002-298) and Zed, From the Shadows (ven-023-166).
  "discard",
  // Round 60 WP-B: `move` — generic displacement, the census' "Effect-driven
  // movement" umbrella. Rule basis: 144 (Standard Move; 144.4.a Base →
  // Battlefield, 144.4.b Battlefield → Base), 144.4.c/810 (Battlefield →
  // Battlefield only with [Ganking]), 355.4/355.4.a (effect Move + Move
  // Destination), 383.1 (the `moved` trigger event), and for zone moves
  // 107.6.f/056.2 owner routing + 124.1/124.2 new-object reset + 436.4.b // RULE-DELETED-IN-1.5: 待语义复核 // RULE-LEGACY-1.1
  // attach detach. Engine paths: actions.ts::moveUnit (Standard Move) and
  // effects.ts::moveUnitByEffect (effect Move) both emit the one `moved`
  // event consumed by triggers.ts; effects.ts::moveCardToZone is the single
  // zone-move primitive (R30). Real consumers: Stellacorn Herder (sfd-048-221)
  // and Treasure Hunter (sfd-130-221) "When I move …", Noxian Drummer
  // (ogn-222-298) "When I move to a battlefield …", plus the effect-move
  // spells Charm (ogn-043-298) and Ride The Wind (ogn-173-298). NOT a Ganking
  // alias: ganking.ts only gates 144.4.c Battlefield → Battlefield, so a
  // Ganking keyword card is not tagged `move` unless it also uses this path.
  // Zone moves through moveCardToZone (return-to-hand / banish) keep their
  // concrete destination tags rather than double-declaring `move`.
  "move",
  // Round 60 WP-B: `equip` — the census' "Equip / Equipment" mechanic. Rule
  // basis: 818.1.c.2 (Equip is short for "[Cost]: Attach this gear to a unit
  // you control"), 818.1.b.1/b.2 (the chosen Unit is the Target / new Top-Most
  // Card), 435.1.f (re-attach detaches from the old bearer), 821.1
  // ([Weaponmaster] grants an Equip choice). Implemented by actions.ts::
  // validateEquipGearAction/applyEquipGear/getEquipGearActions + equipCostFor
  // and chooseWeaponmasterEquip, attaching through gear.ts::attachCardToUnit.
  // Real consumers are the 13 registered Equipment Gear (Guardian Angel, BF
  // Sword, Steraks Gage, … Spinning Axe) and the 5 [Weaponmaster] Units. In
  // this engine the census `equip` and the existing repo tag `equip-attach`
  // are the SAME semantic (one active-Equip path, same 18 definitions), and
  // Round 59 already declared `equip-attach` on all of them, so `equip` is
  // admitted as the census-facing umbrella and deliberately NOT duplicated on
  // those cards. Zero independent `requires` consumers; unlocks no new card.
  "equip",
  // Round 60 WP-C + Round 71: generic action timing across Neutral Open,
  // Showdown Open, Closed/FEPR windows and turn-step transitions (actions.ts,
  // timing.ts, turn.ts). The one documented gap — activating an Add Reaction
  // during a cost payment (430.3 / 2026-10-09 → 431.3), i.e. a legal action at
  // a moment when NO priority window exists — is closed in R71 by
  // `add-reaction.ts` plus the `addReactions` field on playCard /
  // activateAbility / equipGear. The window is validated by executing the
  // declared adds on a throwaway clone and re-running the ordinary validator,
  // so a timing that is illegal for the payer's own action stays illegal.
  // Tests: round71-add-reaction-429-3.test.ts (legal, illegal, exhausted,
  // still-unaffordable rollback, duplicate declaration, non-Add ability).
  "action-timing",

  // activated.ts (registry + base cost components: costXp / costEnergy /
  // costPower / costExhaust / costExhaustUnit / costRecycleFromTrash / xCost),
  // actions.ts::applyActivateAbility (payment before effect, 203/203.1) and
  // timing.ts::resolveNewestFinalized (377.1/377.3). Real global consumers in
  // this batch: Iron Ballista ([E]: Deal 2) and Megatusk (Spend 3 XP:
  // [Ganking]). The tag was already used by RAD-only batch14 definitions; it
  // is admitted here because the mechanism itself is fully implemented.
  "activated-ability",
  // Round 61 WP-A: the Gear CARD TYPE itself (play → Base 148.1.a.1/149.1,
  // Might Bonus 137/150.2/435.1.d, kill 148.1.a.4, Recall 457.1) — implemented // RULE-DELETED-IN-1.5: 待语义复核
  // in gear.ts (applyPlayGear / killGear / recallGearToBase /
  // attachedGearMightBonus / friendlyGearCount). Distinct from gear-attach
  // (434/435/454/457 primitives) and equip-attach (818.1.c.2 active Equip).
  "gear",
  "weaponmaster",
  // Round 61: printed [Temporary] (rule 816) — at the start of the controller's
  // Beginning Phase, before scoring, kill this (816.1.b), executed as a state
  // action by turn.ts::removeTemporaryPermanents (315.2.a, before 315.2.b) with
  // no Chain item; tokens use the 816.3 token path (tokens.ts::isTemporaryToken).
  // Consumers: Petricite Monument, Spinning Axe (temporaryUnattachedOnly, R50).
  "temporary-keyword",
  // Sumpworks Map (d053da5046ab3f53ea043df03b73e8615fce1b81) requires this
  // spelling for the same printed 816.1.b lifecycle: temporary: true is read
  // by turn.ts::removeTemporaryPermanents before scoring.
  "temporary",

  // (Turn to Dust, unl-070-219: "Give a gear [Temporary]"). The lifecycle is
  // the same 816.1.b state action; the grant writes `CardInstance.temporary`,
  // which turn.ts::isTemporaryDefinition already reads. Distinct from the
  // printed-keyword tag above so the printed-claimants census (round61 T6)
  // keeps meaning "cards that PRINT the keyword".
  "temporary-grant",
  // Round 63 WP-B: Recycle (417.1/417.1.a/416.1.c/417.4/417.5) — one // RULE-DELETED-IN-1.5: 待语义复核
  // all-or-nothing Trash→owner's-Main-Deck-bottom primitive in
  // recycle.ts::recycleCardsToDeckBottom/recycleCardsToOwnersDecks/recycleOne,
  // wired into actions.ts cost payment and effects.ts::recycleEffect.
  // Consumers: Garbage Grabber (activation cost), Sabotage / Decree of
  // Strength / Fate Weaver (effect Recycle).
  "recycle",
  // Round 63 WP-B: Tank (815.1/815.1.b/815.1.c) — the one combat-assignment
  // priority primitive in tank.ts::hasTank/damageAssignmentPriority/
  // allocateCombatDamage, consumed by combat.ts::assignDamage.
  // Consumers: Horns of the Dragon / Poppy Defender of the Meek (printed
  // Tank), Block (grants Tank this turn).
  "tank",
  // Round 63 WP-B: Predict (437.1/436.1.a/437.2/436.4/437.4.a) — one // RULE-DELETED-IN-1.5: 待语义复核
  // look-then-Recycle primitive in predict.ts::predict plus the replayable
  // GameState.predictChoice slot answered by actions.ts choosePredict.
  // Consumer: Clairvoyance (Predict 5).
  "predict",
  // Round 63 WP-B: Ganking (810.1/810.1.b/144.4.c) — the battlefield→
  // battlefield Standard-Move permission in ganking.ts (single keyword read
  // effects.ts::hasGanking, wired into actions.ts move enumeration/validation).
  // Consumers: Vault Breaker (grant), Fiora Victorious (Mighty-granted).
  "ganking",
  // Round 63 WP-B: Mighty (707-711) — one live 5+ effective-Might predicate in
  // mighty.ts::isMighty, with upward-crossing events from triggers.ts
  // (`becomesMighty`, 709). Consumers: Fiora Victorious (keyword grant),
  // Fiora Worthy (becomes-Mighty trigger).
  "mighty",
  // Round 63 WP-B: look-hand (108.7.c/d/e; 128.4; 425.1/425.3.a) — the hand
  // access boundary in look-hand.ts::lookAtHand/openHandReveal plus the
  // replayable hand-choice pause. Consumers: Sabotage, Decree of Strength.
  "look-hand",
  // Round 63 WP-B: Accelerate (805.1.b/805.2/805.6) — optional additional cost
  // in accelerate.ts::ACCELERATE_COSTS paid by actions.ts payAccelerate /
  // accelerateAdditionalCostFor, deciding the ready entry state.
  // Consumer: Blazing Scorcher.
  "accelerate",
  // Round 63 WP-B: Level (824.1.b.1/824.1.c/824.1.d) — live XP-gated dependent
  // ability: static Might (effects.ts::effectiveMight), Deflect, Ganking,
  // enters-ready (actions.ts::levelEntersReady) and cost
  // (actions.ts::levelCostReductionFor). Consumers: Targonian Visionary,
  // Bandle Soldier (and the already-registered Master Yi augmentation).
  "level",
  // Round 63 WP-B: Heal (419.1/419.1.a/419.3) — the single damage-clear
  // primitive effects.ts::healEffect, used by Guardian Angel's death
  // replacement, Ending-Phase heal (turn.ts) and Combat Cleanup (combat.ts).
  // Consumer: Guardian Angel.
  "heal",
  // Round 63 WP-B: Deathknell (808.1.c/808.1.d/808.1.d.2) — shared
  // "when I die" frame cards-deathknell.ts::deathknellAbility over the one
  // death exit effects.ts::killBoardCard and triggers.ts died events.
  // Consumers: Watchful Sentry, Ferrous Forerunner, Honest Broker,
  // Machine Evangel.
  "deathknell",
  // Round 66 WP-A: 827 Empower [Cost] — the ACTIVATED KEYWORD ("[Cost]: Empower
  // this. Play only if not Empowered", 827.1.c.1) implemented in
  // cards-empower-cost.ts::empowerCostAbility on top of the activated-ability
  // machinery, with the Empowered STATUS from empower.ts::empowerSource (442.1:
  // binary state, no Might). Real consumers: Applied Researchers (ven-055-166)
  // and Covert Informant (ven-057-166, cards-empower-vendetta.ts).
  "empower",
  // R85: the `empower-vendetta` tag names the SAME 827 keyword for the Vendetta
  // slice, which previously had no consumer and sat in UNSUPPORTED_MECHANICS.
  // It graduates because Covert Informant (ven-057-166) now consumes it for
  // real: `[Empower] [3]` via empowerCostAbility plus the `[Empowered][>]`
  // move clause (828.1.b) gated on the live status. The two sets stay disjoint.
  "empower-vendetta",
  // Round 65 WP-A: 479.1.b copy effects (layer 1) — copy.ts::applyCopyCharacteristics
  // snapshots the source's copyable traits (479.1.b.1: all printed-or-copied
  // traits — Name/Super Type/Type/Tags/Cost/Domain/Rules Text/Effect Text/
  // Might/Might Bonus/Flavor/Art; the engine maps Type/Domain/Cost/Keywords/
  // Might) with duration, restore, expiry and audit records. First real
  // consumer: Mirror Image (unl-200-219)
  // in cards-mirror-image.ts, which copies onto a ready Reflection token
  // (187.6, tokens.ts "Reflection::ready-temporary").
  "copy",
  // Round 64 WP-A: 826 Backline combat damage ordering, including the in-game
  // order choice for the last bucket (826.4.b, R63 closeShowdown pause +
  // chooseBacklineOrder) and the printed damage-last rule (826.3). First real
  // consumer: Enthusiastic Promoter (unl-043-219) in cards-backline.ts.
  "backline",
  "combat-assignment-last",
  // Round 72: 369-370 general Replacement Effects. `replacement.ts` owns the
  // registry (registerReplacementEffect / replacementEffects) and the single
  // dispatch point dispatchReplacementEffects(); `effects.ts::killBoardCard`
  // turns "this permanent is about to die" into a KillEvent (370.1.a) with a
  // pre-replacement snapshot and asks the registry before touching Trash.
  // applyTo=false keeps the ordinary death path intact (370.1: only qualifying
  // events are replaced); true skips the kill entirely (370.1.a.1). One event
  // is replaced at most once (370.2). Real consumer: Guardian Angel
  // (sfd, "If a friendly unit would die, kill this instead. Heal that unit,
  // exhaust it, and recall it." = the rulebook's own Zhonya's Hourglass
  // example), migrated out of the old hardcoded attemptDeathReplacement branch.
  // Tests: round72-replacement-dispatch.test.ts (registry participation,
  // non-applicable does not swallow, once-only, no death record, Deathknell
  // silence, combat parity).
  "replacement-effect",
  // Round 64 WP-B: 823.1.b buff as a resource — buffs.ts::buffUnit / spendBuff,
  // spent through the R47 up-to-N pause (triggers.ts::beginUpToBuffSpend ->
  // spendBuffsAndChannel) with resources.ts::channelRunes(arriveExhausted).
  // First real consumer: Albus Ferros (ogn-230-298) in cards-albus-ferros.ts.
  "buff-resource",
  // R85: static "can't be chosen by enemy spells and abilities" (targeting-immunity.ts).
  "targeting-immunity",
  // B7 — Radiance keyword chapters 830 (Deploy), 831 (Disarm), 832 (Show Off),
  // implemented as PRIMITIVES (deploy.ts / disarm.ts / show-off.ts) and wired
  // through the existing Keyword Trigger / Play-time window pipeline.
  // Deploy/Disarm use `ChainItem.triggerKeyword -> timing.ts::resolveKeywordTrigger`;
  // Show Off uses `PlayTimeChoice` -> `show-off.ts` -> ChainItem.showOff.
  // NO_CONSUMER: the project card snapshot prints none of them today, so no

  "deploy",
  "disarm",
  "show-off",
  // BATCH-3 / RAD: Bonus Damage (712–715). bonus-damage.ts sums the grants per Deal action (714), applies each
  // target's own bonus (715.2) and includes it before Prevent (437.1.a.1). Consumers: Short-Fused Ziggs (RAD) and
  // Annie - Fiery / Void Gate (cards-batch3-bonus-damage.ts).
  "bonus-damage",
  // Additional Turn (734-738). additional-turns.ts owns the queue (enqueueAdditionalTurn / advanceTurnOwner,
  // turn.ts consumes it); Consumer: Time Warp (cards-time-warp.ts). Registered so `requires` stays a subset
  // of IMPLEMENTED_MECHANICS; Time Warp behaviour itself is unchanged (tests/time-warp.test.ts).
  "additional-turn",
  // BB30: "you win the game" as an effect (193 Winning). victory.ts::declareGameWonByEffect writes the SAME
  // game-over fields as the Cleanup victory task / Burn Out (isGameOver / winnerId / gameOverReason /
  // phase "gameOver"); idempotent on an already-over game. Consumer: Gutter Palace (unl-088-219)
  // — cards-gutter-palace.ts:83 (resolve) / :103 (requires); tests/gutter-palace.test.ts.
  // NOT a consumer: The Grand Plaza (cards-r85-score-conditions.ts:81) still throws UnsupportedRule("win-game").
  "win-game",
  // BB49 (LEGEND-21 merge): live "I have [Assault] equal to my [Shield]" grant (807.2). effects.ts::
  // grantAssaultEqualToShield writes TemporaryModifier stat "assaultEqualToShield"; assaultValue reads it live.
  // Consumer: Pride of Nazumah (rad-147-167) — cards-legend-batch21.ts; tests/legend21-grant-semantics.test.ts.
  "assault-equal-to-shield-grant",
  // BB49 (LEGEND-21 merge): Boy Who Shattered Time (rad-139-167). "cost-reduction-next-unit" = unit-only
  // next-card credit (next-card-discount.ts, legion.ts::markCardPlayed); "granted-keyword" = ledger keyword
  // grant (effects.ts::grantKeyword) used for the "Kill me at end of turn" rider (turn.ts, 317.1).
  // Tests: tests/legend21-grant-semantics.test.ts.
  "cost-reduction-next-unit",
  "granted-keyword",
]);

/** Mechanics the engine explicitly does NOT support yet (fail loudly). */
export const UNSUPPORTED_MECHANICS: ReadonlySet<string> = new Set([
  // R85: "empower-vendetta" was removed from this set — Covert Informant
  // (ven-057-166) is a real production consumer of the 827 Empower [Cost]
  // ACTIVATED keyword (see cards-empower-vendetta.ts), so the tag graduated to
  // IMPLEMENTED_MECHANICS. The two sets remain disjoint by fact.
  "chain-focus-reaction-window-advanced", // advanced Add/Trigger windows (346.1)
  // R85: "forced-play" graduated to IMPLEMENTED_MECHANICS (Bone Skewer), and
  // the `persistent-permission` tag GRADUATED too when facedown-view.ts landed
  // (Scuttle Crab's facedown-view grant). Sets stay disjoint by fact.
  // R84 P2 — Radiance (Core Rules 2026-10-09 lock) new keyword chapters.
  // B7 implemented 830 Deploy, 831 Disarm and 832 Show Off as primitives;
  // all three are in IMPLEMENTED_MECHANICS (deploy.ts / disarm.ts / show-off.ts)
  // and are removed from this set — the two sets are disjoint by fact, not by
  // exception.
  //
  // No Radiance card is registered yet, so these tags have NO_CONSUMER; see
]);

/**
 * R84 DEFERRED-1.5 ledger link (口径 B). Mechanic-level supportNotes: each entry
 * "rule-1.5-deferred:<rule-id>" says that mechanic is touched by a Core Rules
 * 2026-10-09 semantic change that is NOT implemented yet (engine still follows
 * the pre-1.5 behaviour for these clauses even though the active lock moved to
 * core-20261009 on 2026-10-30 — the lock version names the text we are
 * accountable to, the ledger names what is still unimplemented).
 * existing gap, and does not alter IMPLEMENTED_MECHANICS / UNSUPPORTED_MECHANICS.
 * Keys are mechanicIds from packages/analysis MECHANIC_DEFINITIONS.
 */
export const MECHANIC_SUPPORT_NOTES: Readonly<Record<string, readonly string[]>> = {
  "action-timing": [],
  "additional-cost": [],
  // R84 support-notes pass — PARTIAL, not complete.
  // Landed: the `banished` trigger event (types.ts::BanishRecord,
  // effects.ts::moveCardToZone, triggers.ts, tests/mech-banish-triggered.test.ts).
  // Landed and WIRED by Smite (unl-007-219, smite.ts): a Kill on a Unit marked
  // `banishOnDeathTurn === state.turnCount` is replaced by a move to its
  // owner's Banishment (428.1), with no DeathRecord and no Deathknell
  // (383.2.c.3.a). See tests/mech-smite.test.ts.
  // Still unwired: the generic TrashDestinationEvent dispatcher — Smite's
  // replacement hangs off the KILL event, which is the event a doomed Board
  // Unit actually produces; trash-destination remains for effects that banish
  // from a non-Board zone (Endless Riches, later batch).
  // 358.5: intra-action rollback + stable effect ids landed; transactional replay
  // call sites are wired. Cross-action undo is out of scope per decision #144 /
  // 358.3.b (current card/process only); it is not a missing 358.5 behavior.
  banish: [
    "PARTIAL: triggered slice landed (banishEvents + triggers.ts `banished`); kill-time banish replacement wired by Smite",
    "NO_CONSUMER: TrashDestinationEvent + dispatchTrashDestinationReplacement still have zero production callers (non-Board banish sources unregistered)",
    "358.5: intra-action rollback + stable effect ids landed; transactional replay call sites wired; cross-action undo out of scope (#144 / 358.3.b)",
  ],
  "battlefield-control": [],
  conditional: [],
  // R84 support-notes pass — PARTIAL.
  // Landed: 479.1.b copy layer with snapshot/restore/expiry (copy.ts,
  // copy-exit-hook.ts), 479.1 layer order (layers.ts, tests/copy-p1-*.test.ts).
  // Real closed loop: Mirror Image (cards-mirror-image.ts) copies onto a
  // Reflection token end to end.
  copy: [
    "PARTIAL: P0 lifecycle + P1 layer pipeline landed; Mirror Image is the closed loop",
  ],
  "cost-modification": [],
  counter: [],
  deathknell: [],
  // B7 — 830 Deploy (Core Rules 2026-10-09). 830.1.a: Deploy is present on Gear.
  // 830.1.b: "Play or create this only to a battlefield" (Base play blocked by
  // deploy.ts::deployGearBaseBlocked for a definition that declares `deploy`),
  // "not recalled in cleanups" (830.1.b.3, cleanup.ts), "when an opponent holds
  // here, kill this" (830.1.b, triggers.ts/timing.ts keyword path). 830.2:
  // presence only. Card consumer: Banner of Conquest (cards-real.ts, rad-002-167).
  // Kept EMPTY on purpose: no proven gap is recorded for deploy (the
  // Base-play block applies to definitions declaring `requires: ["deploy"]`;
  // fixtures without it keep Base play, see tests/mech-b7-radiance.test.ts).
  deploy: [],
  equip: [],
  fight: [],
  "for-each": [],
  hidden: [],
  kill: [],
  move: [],
  "multi-target": [],
  "power-payment": [],
  // R84 support-notes pass — PARTIAL.
  // Landed: Showdown chain creation + Add-ability Focus preservation

  // (add-reaction.ts, 431.3, tests/round71-add-reaction-429-3.test.ts).
  // NO_CONSUMER: the only production `reactionTimed` ability is Honeyfruit's
  // ADD ability (cards-r78-activated-add.ts); no non-Add `[Reaction][>]`
  // activated ability is registered, so that branch is exercised by tests only.
  // Unmodelled: Showdown activation legality (347.1) still fails explicitly.
  reaction: [
    "PARTIAL: Showdown window + Add Focus landed; Add-Reaction-as-cost (431.3) landed",
    "NO_CONSUMER: non-Add `[Reaction][>]` activated abilities have no registered card; 347.1 Showdown activation legality still unsupported",
  ],
  // R84 support-notes pass — PARTIAL.
  // Landed in production: registry + kill dispatch in replacement.ts, called from
  // effects.ts::killBoardCard, with 370.2 once-only and 372.1 chooser semantics.
  // Real consumers: Guardian Angel (effects.ts), Soraka, Wanderer
  // (cards-r83-spells.ts) and Smite (smite.ts) — all narrow to kind === "kill".
  // Smite is the first consumer of a KILL-side replacement stated on the
  // victim ("if it would die this turn, banish it instead") rather than on a
  // source permanent; its marker is CardInstance.banishOnDeathTurn.
  // NOT wired: the trash-destination event (367/369/429.1) has a dispatcher but
  // no production call site; a doomed Board Unit is a Kill event, so Smite did
  // not need it. "Would go to Trash" from a non-Board zone is still not
  // replaceable in live play (Endless Riches, later batch).
  "replacement-effect": [
    "PARTIAL: kill event dispatch wired (Guardian Angel, Soraka, Smite); 370.2/372.1 semantics covered",
    "NO_CONSUMER: trash-destination event dispatcher has no production caller — non-Board 'would go to Trash' is not replaceable in live play",
  ],
  "return-to-hand": [],
  // R84 support-notes pass — PARTIAL.
  // Landed: hand reveals (look-hand.ts::openHandReveal + revealedHands projection)
  // with real consumers (Bone Skewer / Scuttle Crab in cards-look-hand.ts), and
  // deck reveals (openDeckReveal + revealedDecks projection) with snapshot,

  // R85: Apprentice Smith (cards-move-reveal.ts) is the FIRST production caller
  // of openDeckReveal — the deck-Reveal slice now has a live consumer, not just
  // tests. The remaining NO_CONSUMER note is the facedown seam.
  // NO_CONSUMER: facedown/opponent-Hidden read permission (Scuttle Crab) is a
  // seam only — handReveals is a snapshot, not a board-view grant.
  reveal: [
    "PARTIAL: hand reveal landed with production consumers; deck reveal record/projection landed",
    "COVERED: openDeckReveal has a production caller (Apprentice Smith, cards-move-reveal.ts)",
    "NO_CONSUMER: facedown / persistent-permission read of opponent Hidden cards is a declared seam only",
  ],
  "temporary-keyword": [],
  "temporary-modifier": [],
  "token-create": [],
  "triggered-ability": [],
  weaponmaster: [],
};
