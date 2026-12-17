# Core Concepts

- A rules entity ID identifies a card definition. An instance ID identifies one physical copy in the simulation. Several copies can share an entity ID, and a printing ID identifies a specific printing.
- A Duel deck has a Legend, a chosen champion included in its main deck, a rune pool and battlefield choices. The quickstart supplies 40 main-deck entries, 12 runes and three battlefield choices per seat.
- `CardLookup` resolves IDs to `CardInfo`. Supply accurate types, domains, costs, Might, keywords and tags where relevant. Engine definitions and lookup data serve different roles, so the quickstart derives costs from definitions and supplies the additional metadata its deck needs.
- `GameState` tracks public and private zones, turn and priority, the Chain, pending decisions and terminal state. Use `getGameResult` to read the result and `getObservation` to build a seat's view.

Strict setup checks registration and specific structural requirements. An application that accepts user-submitted decks must implement format and printing legality checks for its target environment.
