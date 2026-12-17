import { registerCard } from "./carddefs.js";
import { registerBuffedUnitDeathRecall, SettTheBoss } from "./cards-sett-batch2.js";
import { SETT_PRINTINGS } from "./legend-printing-ids.js";

for (const [entityId, printingId] of Object.entries(SETT_PRINTINGS)) {
  registerCard({
    ...SettTheBoss,
    entityId,
    requires: ["replacement-effect", "exhaust", "triggered-ability", "buff-resource"],
    ruleBasis: `core-20261009 ${printingId}: When a buffed unit you control would die, you may pay :rb_rune_rainbow: and exhaust me to spend its buff and recall it exhausted instead. When you conquer, ready me.`,
  });
  registerBuffedUnitDeathRecall(entityId, `${entityId}:buffed-unit-would-die`, "exhaustRecall");
}
