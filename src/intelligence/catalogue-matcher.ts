import Fuse from "fuse.js";
import type { CatalogueEntry } from "../application/repositories";
import type { TargetSelector } from "./contracts";
import { canonicalCrossScriptKey, normalizeCatalogueKey } from "./normalizer";

export type MatchResult =
  | { kind: "EXACT"; entry: CatalogueEntry }
  | { kind: "AMBIGUOUS"; candidates: CatalogueEntry[] }
  | { kind: "FUZZY"; candidates: CatalogueEntry[] }
  | { kind: "NO_MATCHING_VARIANT" }
  | { kind: "UNKNOWN" };

// Controlled cross-script phonetic normalization for known Hindi/English billing
// script variations (e.g. Devanagari transliteration "motichur" vs "motichoor").
const CROSS_SCRIPT_EQUIVALENTS: Record<string, string> = {
  "kaju katli": "kaju katli",
  "kaju katali": "kaju katli",
  "kaju ki katli": "kaju katli",
  "kaju ki katali": "kaju katli",
  "kaju katri": "kaju katli",
  "motichur laddu": "motichoor laddu",
  "motichur ke laddu": "motichoor laddu",
  "motichoor ke laddu": "motichoor laddu",
  "motichoor ladoo": "motichoor laddu",
  "motichur ladoo": "motichoor laddu",
  "laddoo": "motichoor laddu",
  "ladoo": "motichoor laddu",
  "laddu": "motichoor laddu",
  "samosa": "samosa",
  "samose": "samosa",
  "samoson": "samosa",
  "rasmalai": "rasmalai box",
  "rasmalai boks": "rasmalai box",
  "gulab jamun": "gulab jamun",
  "jalebi": "jalebi",
  "jalebiya": "jalebi",
  "kachori": "kachori",
  "kachauri": "kachori",
  "lassi": "lassi",
  "gud de": "good day",
  "good day": "good day",
  "maigi": "maggi",
  "magi": "maggi",
  "maggi": "maggi",
  "parle ji": "parle g",
  "parle g": "parle g",
  "chaval": "chawal",
  "chaawal": "chawal",
  "chawal": "chawal",
  "basmati chaval": "basmati rice",
  "basmati chawal": "basmati rice",
  "tel": "oil",
  "sarson ka tel": "oil",
  "chini": "cheeni",
  "cheeni": "cheeni",
  "shakkar": "cheeni",
  "dudh": "milk",
  "doodh": "milk",
};

export function canonicalKeysForPhrase(phrase: string, unitHint?: string): string[] {
  const base = normalizeCatalogueKey(phrase);
  if (!base) return [];

  const variants = new Set<string>([base]);
  const withoutConnectors = base
    .replace(/(?:^|\s)(ki|ke|ka|की|के|का)(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (withoutConnectors) variants.add(withoutConnectors);

  if (unitHint) {
    const unitLower = unitHint.toLowerCase();
    variants.add(`${base} ${unitLower}`);
    if (withoutConnectors) variants.add(`${withoutConnectors} ${unitLower}`);
  }

  // Only apply Devanagari transliteration & controlled phonetic map when Devanagari
  // script or an exact known Hinglish equivalent exists, so genuine typos like
  // "kaju katlee" remain fuzzy-matched for confirmation.
  const hasDevanagari = /[\u0900-\u097F]/u.test(base);
  if (hasDevanagari) {
    const transliterated = canonicalCrossScriptKey(base);
    if (transliterated) {
      variants.add(transliterated);
      const mapped = CROSS_SCRIPT_EQUIVALENTS[transliterated];
      if (mapped) variants.add(mapped);
    }
    if (withoutConnectors) {
      const translitNoConn = canonicalCrossScriptKey(withoutConnectors);
      if (translitNoConn) {
        variants.add(translitNoConn);
        const mapped = CROSS_SCRIPT_EQUIVALENTS[translitNoConn];
        if (mapped) variants.add(mapped);
      }
    }
  } else {
    const mapped = CROSS_SCRIPT_EQUIVALENTS[base] ?? CROSS_SCRIPT_EQUIVALENTS[withoutConnectors];
    if (mapped) variants.add(mapped);
  }

  return [...variants];
}

export function entryExactKeys(entry: CatalogueEntry): Set<string> {
  const keys = new Set<string>();
  const add = (raw: string) => {
    const norm = normalizeCatalogueKey(raw);
    if (norm) keys.add(norm);
    const cross = canonicalCrossScriptKey(raw);
    if (cross) keys.add(cross);
  };
  add(entry.name);
  add(entry.label);
  for (const alias of entry.aliases) {
    add(alias.alias);
  }
  return keys;
}

export function phraseMatchesCatalogueEntry(
  phrase: string,
  entry: CatalogueEntry,
  unitHint?: string,
): boolean {
  const key = normalizeCatalogueKey(phrase);
  if (!key) return false;
  if (entry.sku.toLowerCase() === key) return true;
  const candidateKeys = canonicalKeysForPhrase(phrase, unitHint);
  const entryKeys = entryExactKeys(entry);
  return candidateKeys.some((candidate) => entryKeys.has(candidate));
}

function matchesSelector(entry: CatalogueEntry, selector?: TargetSelector): boolean {
  if (!selector) return true;

  if (selector.sku && entry.sku.toLowerCase() !== selector.sku.toLowerCase()) {
    return false;
  }

  if (selector.pricePoint) {
    const expectedMinor = Number(selector.pricePoint) * 100;
    const attrPrice =
      typeof entry.attributes.price_point_minor === "number"
        ? entry.attributes.price_point_minor
        : undefined;
    const labelNormalized = normalizeCatalogueKey(entry.label);
    const hasPriceToken = new RegExp(`(?:^|\\s|₹)${selector.pricePoint}(?:\\s|$)`).test(labelNormalized);
    if (attrPrice !== undefined) {
      if (attrPrice !== expectedMinor) return false;
    } else if (!hasPriceToken) {
      return false;
    }
  }

  if (selector.attributes) {
    for (const [key, value] of Object.entries(selector.attributes)) {
      const actual = entry.attributes[key];
      const normalizedValue = value.toLowerCase();
      if (typeof actual === "string" && actual.toLowerCase() === normalizedValue) {
        continue;
      }
      if (normalizeCatalogueKey(entry.label).includes(normalizedValue)) {
        continue;
      }
      return false;
    }
  }

  return true;
}

function sortDeterministically(entries: readonly CatalogueEntry[]): CatalogueEntry[] {
  return [...entries].sort((a, b) => {
    const skuCmp = a.sku.localeCompare(b.sku);
    if (skuCmp !== 0) return skuCmp;
    return a.variantId.localeCompare(b.variantId);
  });
}

function uniqueByVariant(entries: readonly CatalogueEntry[]): CatalogueEntry[] {
  const seen = new Set<string>();
  const unique: CatalogueEntry[] = [];
  for (const entry of entries) {
    if (!seen.has(entry.variantId)) {
      seen.add(entry.variantId);
      unique.push(entry);
    }
  }
  return unique;
}

export function matchCatalogue(
  phrase: string,
  catalogue: readonly CatalogueEntry[],
  selector?: TargetSelector,
  unitHint?: string,
): MatchResult {
  const key = normalizeCatalogueKey(phrase);
  if (!key) return { kind: "UNKNOWN" };

  // 1. Explicit SKU match
  const skuMatches = catalogue.filter((entry) => entry.sku.toLowerCase() === key);
  if (skuMatches.length > 0) {
    const filtered = skuMatches.filter((entry) => matchesSelector(entry, selector));
    if (filtered.length === 1) return { kind: "EXACT", entry: filtered[0] };
    if (filtered.length === 0) return { kind: "NO_MATCHING_VARIANT" };
    return { kind: "AMBIGUOUS", candidates: sortDeterministically(filtered) };
  }

  // 2 & 3. Exact normalized variant label, alias, cross-script key, or parent family
  const matchKeys = canonicalKeysForPhrase(phrase, unitHint);
  const exactPool = uniqueByVariant(
    catalogue.filter((entry) => {
      const keys = entryExactKeys(entry);
      return matchKeys.some((candidateKey) => keys.has(candidateKey));
    }),
  );

  if (exactPool.length > 0) {
    const filtered = exactPool.filter((entry) => matchesSelector(entry, selector));
    if (filtered.length === 1) {
      return { kind: "EXACT", entry: filtered[0] };
    }
    if (filtered.length > 1) {
      return { kind: "AMBIGUOUS", candidates: sortDeterministically(filtered) };
    }
    return { kind: "NO_MATCHING_VARIANT" };
  }

  // 4. Fuzzy candidate matching via Fuse.js (requires explicit operator confirmation)
  const searchable = catalogue.flatMap((entry) => {
    const terms = new Set([
      normalizeCatalogueKey(entry.name),
      normalizeCatalogueKey(entry.label),
      entry.sku.toLowerCase(),
      ...entry.aliases.map((a) => normalizeCatalogueKey(a.alias)),
    ]);
    return [...terms].map((term) => ({ entry, term }));
  });

  const fuzzyQuery = /[\u0900-\u097F]/u.test(key) ? canonicalCrossScriptKey(key) : key;
  const fuse = new Fuse(searchable, {
    keys: ["term"],
    threshold: 0.3,
    includeScore: true,
    ignoreLocation: true,
    minMatchCharLength: 2,
  });

  const hits = fuse.search(fuzzyQuery);
  if (hits.length > 0) {
    const bestByVariant = new Map<string, { entry: CatalogueEntry; score: number }>();
    for (const hit of hits) {
      const entry = hit.item.entry;
      if (!matchesSelector(entry, selector)) continue;
      const score = hit.score ?? 1;
      const existing = bestByVariant.get(entry.variantId);
      if (!existing || score < existing.score) {
        bestByVariant.set(entry.variantId, { entry, score });
      }
    }
    const ranked = [...bestByVariant.values()]
      .sort((a, b) => {
        if (a.score !== b.score) return a.score - b.score;
        const labelCmp = a.entry.label.localeCompare(b.entry.label);
        if (labelCmp !== 0) return labelCmp;
        return a.entry.variantId.localeCompare(b.entry.variantId);
      })
      .slice(0, 3)
      .map((item) => item.entry);

    if (ranked.length > 0) {
      return { kind: "FUZZY", candidates: ranked };
    }
    if (selector) {
      return { kind: "NO_MATCHING_VARIANT" };
    }
  }

  return { kind: "UNKNOWN" };
}

export function filterEntriesBySelector(
  entries: readonly CatalogueEntry[],
  selector: TargetSelector,
): CatalogueEntry[] {
  return sortDeterministically(entries.filter((entry) => matchesSelector(entry, selector)));
}

function boundedEditDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 3) return Math.abs(m - n);
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j += 1) prev[j] = curr[j];
  }
  return prev[n];
}

/**
 * Resolves a product phrase against a restricted candidate pool (such as existing
 * cart variants) using exact matching, Fuse.js fuzzy scoring, and bounded
 * cross-script phonetic edit similarity while never falling back arbitrarily.
 */
export function matchScopedCandidatesFuzzy(
  phrase: string,
  entries: readonly CatalogueEntry[],
  selector?: TargetSelector,
  unitHint?: string,
): CatalogueEntry[] {
  if (entries.length === 0) return [];
  const filteredPool = entries.filter((e) => matchesSelector(e, selector));
  if (filteredPool.length === 0) return [];

  const fuseResult = matchCatalogue(phrase, filteredPool, selector, unitHint);
  if (fuseResult.kind === "EXACT") return [fuseResult.entry];
  if (fuseResult.kind === "AMBIGUOUS" || fuseResult.kind === "FUZZY") {
    return fuseResult.candidates;
  }

  const queryKeys = canonicalKeysForPhrase(phrase, unitHint);
  const primaryQuery = canonicalCrossScriptKey(phrase);
  if (primaryQuery && !queryKeys.includes(primaryQuery)) queryKeys.push(primaryQuery);

  let bestDist = Infinity;
  const scored: { entry: CatalogueEntry; dist: number }[] = [];

  for (const entry of filteredPool) {
    const entryKeys = entryExactKeys(entry);
    let minEntryDist = Infinity;
    for (const qk of queryKeys) {
      if (qk.length < 4) continue;
      for (const ek of entryKeys) {
        if (ek.length < 4) continue;
        const maxLen = Math.max(qk.length, ek.length);
        const maxAllowed = maxLen >= 8 ? 2 : 1;
        const d = boundedEditDistance(qk, ek);
        if (d <= maxAllowed && d / maxLen <= 0.25 && d < minEntryDist) {
          minEntryDist = d;
        }
      }
    }
    if (minEntryDist < Infinity) {
      scored.push({ entry, dist: minEntryDist });
      if (minEntryDist < bestDist) bestDist = minEntryDist;
    }
  }

  return sortDeterministically(
    scored.filter((s) => s.dist === bestDist).map((s) => s.entry),
  ).slice(0, 3);
}
