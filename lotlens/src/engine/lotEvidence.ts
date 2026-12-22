/**
 * Decides what a lot code typed by a human actually proves.
 *
 * This is the food-safety boundary of LotLens, so every rule here is precautionary:
 * a value only clears product when it names exactly one lot AND that lot is on the
 * certified clean list. Everything else (blank, illegible, two lots, unknown lot) is
 * reported as such, and the propagation engine keeps the product on hold.
 */

/** What a single log field (or CSV cell) says. */
export type LotReading =
  | { kind: 'CODE'; code: string }
  | { kind: 'MISSING' }
  | { kind: 'UNCLEAR'; text: string };

/** What a lot code means for the current incident. */
export type LotVerdict = 'DEFECTIVE' | 'CLEAN' | 'UNKNOWN';

export interface LotReference {
  defectCode: string | null;
  cleanCodes: Set<string>;
}

const MISSING_VALUE_TOKENS = new Set([
  'MISSING',
  '[MISSING]',
  'MANQUANT',
  '[MANQUANT]',
  'TBD',
  'TODO',
  'N/A',
  'NA',
  'UNKNOWN',
  'UNVERIFIED',
  'PENDING',
  'NONE',
]);

// One unbroken word, e.g. "B16", "EL-904" or "2024/118". The engine then checks it
// against the known lots, so an ordinary word such as "ILLEGIBLE" can never clear anything.
const SINGLE_WORD = /^\S+$/;

// A placeholder with a remark around it, e.g. "[MISSING] - check floor binder".
const PLACEHOLDER_WITH_REMARK =
  /\b(MISSING|MANQUANT|TO\s*VERIFY|UNVERIFIED|UNKNOWN|TBD|PENDING)\b/;

// One code with an optional "Lot"/"Batch" label and an optional verification remark, e.g.
// "Lot B16 (verified on floor)". Digits, "?" and words such as "then" are not accepted in
// the remark because they usually mean that a second lot or a doubt is being described.
const LABELLED_CODE =
  /^(?:(?:LOT|BATCH)[\s:#]+)?((?=\S*\d)[A-Z0-9](?:[A-Z0-9._/-]*[A-Z0-9])?)(?:[\s,;:–—-]*\(?\s*(?:VERIFIED|CONFIRMED|CHECKED)\b(?!.*\b(?:NOT|OR|AND|THEN|EXCEPT|BUT)\b)[^0-9?]*)?$/;

/**
 * Normalizes a lot code read from Confluence or user input for deterministic comparison.
 * Returns null when the value is blank or only a placeholder ("TBD", "-", "—", "...").
 */
export function normalizeLotCode(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const upper = raw
    .trim()
    .replace(/^['"`]+|['"`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  // Without a single letter or digit there is no code: people type "-", "—" or "..." for "blank"
  if (!/[\p{L}\p{N}]/u.test(upper) || MISSING_VALUE_TOKENS.has(upper)) {
    return null;
  }
  if (/^\[?\s*(MISSING|MANQUANT|TBD|TO\s*VERIFY|UNVERIFIED|UNKNOWN|PENDING)\s*\]?$/.test(upper)) {
    return null;
  }
  return upper;
}

/** Reads one field value without guessing: exactly one lot, nothing recorded, or unclear. */
export function readLotText(raw: string | null | undefined): LotReading {
  const text = normalizeLotCode(raw);
  if (text === null) {
    return { kind: 'MISSING' };
  }
  if (SINGLE_WORD.test(text)) {
    return { kind: 'CODE', code: text };
  }
  if (PLACEHOLDER_WITH_REMARK.test(text)) {
    return { kind: 'MISSING' };
  }
  const labelled = text.match(LABELLED_CODE);
  return labelled ? { kind: 'CODE', code: labelled[1] } : { kind: 'UNCLEAR', text };
}

/**
 * Combines every reading found for the same production run (several page rows or CSV rows).
 * They must all name the same lot; any disagreement or gap makes the whole run unclear.
 */
export function combineLotReadings(readings: LotReading[]): LotReading {
  if (readings.every((r) => r.kind === 'MISSING')) {
    return { kind: 'MISSING' };
  }
  const values = Array.from(
    new Set(
      readings.map((r) =>
        r.kind === 'CODE' ? r.code : r.kind === 'UNCLEAR' ? r.text : '[MISSING]'
      )
    )
  );
  if (values.length === 1) {
    return readings[0];
  }
  return { kind: 'UNCLEAR', text: values.join(' / ') };
}

/** Comparison key that ignores spacing and punctuation: "B-17", "B 17" and "B17" are equal. */
function looseLotKey(code: string): string {
  return code.replace(/[^\p{L}\p{N}]+/gu, '');
}

export function buildLotReference(
  defectiveLotCode: string,
  clearedLotCodes: string[]
): LotReference {
  return {
    defectCode: normalizeLotCode(defectiveLotCode),
    cleanCodes: new Set(
      clearedLotCodes
        .map((code) => normalizeLotCode(code))
        .filter((code): code is string => code !== null)
    ),
  };
}

/**
 * Classifies a lot against the incident. The asymmetry is deliberate: a spelling variant of
 * the defective lot counts as defective, but only an exact match can certify a lot as clean.
 */
export function classifyLot(
  code: string | null | undefined,
  reference: LotReference
): LotVerdict {
  const normalized = normalizeLotCode(code);
  if (normalized === null) {
    return 'UNKNOWN';
  }
  if (normalized === reference.defectCode) {
    return 'DEFECTIVE';
  }
  if (reference.cleanCodes.has(normalized)) {
    return 'CLEAN';
  }
  if (
    reference.defectCode !== null &&
    looseLotKey(normalized) === looseLotKey(reference.defectCode)
  ) {
    return 'DEFECTIVE';
  }
  return 'UNKNOWN';
}

/** Parses a user-entered list of certified clean lots, e.g. "S41, S40". */
export function parseLotCodeList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,;\n]+/)
        .map((code) => normalizeLotCode(code))
        .filter((code): code is string => code !== null)
    )
  );
}
