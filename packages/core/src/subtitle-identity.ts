const printingsByName: Readonly<Record<string, readonly string[]>> = {
  "Jarvan IV, Martial Paragon": ["rad-091-167", "rad-091a-167"],
  "Jarvan IV, Royal Heir": ["rad-133-167", "rad-133a-167"],
  "K'Sante, Dauntless": ["rad-045-167", "rad-045a-167"],
  "K'Sante, Courageous": ["rad-086-167", "rad-086a-167", "rad-178-167"],
  "Riven, Broken Blade": ["rad-043-167", "rad-043a-167"],
  "Riven, Deserter": ["rad-114-167", "rad-114a-167"],
  "Seraphine, Inspiring": ["rad-065-167", "rad-065a-167"],
  "Seraphine, Not Alone": ["rad-138-167", "rad-138a-167", "rad-sp5-005"],
};

const nameByPrinting = new Map<string, string>();
const fullKeys = new Map<string, string>();
const bareKeys = new Set<string>();
const spelling = (key: string) => key.replace(/['’, -]/g, "");
for (const [name, printings] of Object.entries(printingsByName)) {
  for (const printing of printings) nameByPrinting.set(printing, name);
  fullKeys.set(spelling(`${name}::Unit`), `${name}::Unit`);
  bareKeys.add(spelling(`${name.split(", ")[0]}::Unit`));
}

export function subtitlePrintingName(printingId: string): string | undefined {
  return nameByPrinting.get(printingId);
}

export function subtitleKeyForSpelling(key: string): string | undefined {
  return fullKeys.get(spelling(key));
}

export function restoreSubtitleKey(key: string, printingId?: string): string | undefined {
  const normalized = spelling(key);
  const full = fullKeys.get(normalized);
  const printedName = printingId && subtitlePrintingName(printingId);
  if (bareKeys.has(normalized)) {
    return printedName && spelling(`${printedName.split(", ")[0]}::Unit`) === normalized
      ? `${printedName}::Unit` : undefined;
  }
  if (printingId && (full || printedName) && full !== `${printedName}::Unit`) return undefined;
  return full ?? key;
}
