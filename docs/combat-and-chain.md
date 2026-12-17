# Combat & Chain Resolution

Movement can stage a showdown at a battlefield. A contested battlefield can produce a combat showdown with designated attackers and defenders. The engine handles Focus in showdowns and Priority during Chain interactions. Participants choose from the generated options, including passes or special choices when offered.

Finalized Chain items resolve newest first once the required Priority passes occur. Trigger collection, choosing targets and costs, and finalization can open additional decisions. Combat can likewise pause for action or damage assignment choices. Continue through the action API so the engine can apply damage, cleanup and scoring in their proper order.

Action results can contain event records. The Chain and rule events expose lifecycle steps such as item creation, resolution, countering and failure when the corresponding event recording is enabled.
