# Legal Actions

1. Ask `getLegalActions(state, playerId)` for the current decision. Some pending choices belong to a specific player, so inspect the decision and its owner when scheduling a seat.
2. Preserve the complete action payload. It can include targets, payment choices, battlefield choices or a trigger index.
3. Use `validateAction` for a preflight check if needed. Pass the current state and the original game RNG to `applyAction`, and handle `error` and `cancelled` in the result.
4. Adopt the returned state and recompute the action menu. A saved menu can become stale after an action, even within one turn.

Use `getObservation(state, playerId)` when presenting game information to a seat. Keep full state, deck order and private replay inputs on the trusted side of the application. A terminal game's legal action menu is empty.
