export interface KeywordCharacteristic {
  readonly keywordId: string;
  readonly value: number;
}

export type KeywordScope = "PRINTED_ONLY" | "EFFECTIVE";

export function parseKeyword(token: string): KeywordCharacteristic {
  const normalized = token.trim().toLowerCase();
  const suffix = /\s+(\d+)$/.exec(normalized);
  return suffix
    ? { keywordId: normalized.slice(0, suffix.index), value: Number(suffix[1]) }
    : { keywordId: normalized, value: 1 };
}

const ADDITIVE_KEYWORDS = Object.freeze(["assault", "deflect", "shield", "hunt", "disarm", "vision", "deathknell", "show off"]);

export function keywordStacks(keywordId: string): boolean {
  return ADDITIVE_KEYWORDS.includes(keywordId);
}

export function combineKeywordValues(keywordId: string, current: number, next: number): number {
  return keywordStacks(keywordId) ? current + next : Math.max(current, next);
}

export function tokenValue(tokens: readonly string[] | undefined, keywordId: string): number {
  let total = 0;
  for (const token of tokens ?? []) {
    const parsed = parseKeyword(token);
    if (parsed.keywordId === keywordId) {
      total = combineKeywordValues(keywordId, total, parsed.value);
    }
  }
  return total;
}
