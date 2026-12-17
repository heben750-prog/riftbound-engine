# Card Effects

`CardDefinition` combines a rules entity ID with characteristics such as card type, costs, targets, timing, static modifiers, triggered abilities and effect handlers. Different definitions use different subsets of those fields. Import `@riftbound/core` to initialize the built-in registrations before using `getCardDefinition`.

The registry exposes global, RAD, Battlefield and Rune scopes. A registered definition can carry a registration-only status. Game setup checks admission and can reject unsupported or text-ambiguous entities. For coverage counts and interpretation, see [Card Coverage](card-coverage.md).

Drive effects through normal legal actions. A card may create Chain items or open a follow-up decision. The engine applies requirements such as target eligibility, timing and costs as it advances. Test effects through the action API when they depend on a decision window or on the ordering of other effects.
