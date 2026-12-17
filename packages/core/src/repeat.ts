import type { ChainItem } from "./types.js";

export function repeatChoicesOf(item: ChainItem) {
  const paid = item.paidRepeatElections;
  if (paid) return {
    count: paid.length,
    targets: paid.map(election => election.targets),
    battlefields: paid.some(election => election.battlefieldChoice !== undefined)
      ? paid.flatMap(election => election.battlefieldChoice === undefined ? [] : [election.battlefieldChoice]) : undefined,
    modes: item.chosenMode === undefined ? undefined : paid.map(election => election.mode ?? item.chosenMode!),
  };
  return {
    count: !item.repeatPaid ? 0 : item.additionalRepeatCostsPaid ? item.repeatTargets!.length : 1,
    targets: item.repeatTargets,
    battlefields: item.repeatBattlefieldChoices,
    modes: item.repeatModes,
  };
}
