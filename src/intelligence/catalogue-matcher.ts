import Fuse from "fuse.js";
import type { CatalogueEntry } from "../application/repositories";
import type { TargetSelector } from "./contracts";
import { normalizeCatalogueKey } from "./normalizer";

export type MatchResult =
  | { kind: "EXACT"; entry: CatalogueEntry }
  | { kind: "AMBIGUOUS"; candidates: CatalogueEntry[] }
  | { kind: "FUZZY"; candidates: CatalogueEntry[] }
  | { kind: "NO_MATCHING_VARIANT" }
  | { kind: "UNKNOWN" };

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

  // 2. Exact normalized variant label or variant alias
  const matchKeys = unitHint ? [key, `${key} ${unitHint.toLowerCase()}`] : [key];
  const exactVariantMatches = uniqueByVariant(
    catalogue.filter((entry) => {
      const labelKey = normalizeCatalogueKey(entry.label);
      if (matchKeys.includes(labelKey)) return true;
      return entry.aliases.some((alias) => matchKeys.includes(normalizeCatalogueKey(alias.alias)));
    }),
  );

  // 3. Exact normalized product family name
  const familyMatches = uniqueByVariant(
    catalogue.filter((entry) => matchKeys.includes(normalizeCatalogueKey(entry.name))),
  );

  const exactPool = uniqueByVariant([...exactVariantMatches, ...familyMatches]);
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

  // 4. Fuzzy candidate matching via Fuse.js (never auto-billed without confirmation)
  const searchable = catalogue.flatMap((entry) => {
    const terms = new Set([
      normalizeCatalogueKey(entry.name),
      normalizeCatalogueKey(entry.label),
      entry.sku.toLowerCase(),
      ...entry.aliases.map((a) => normalizeCatalogueKey(a.alias)),
    ]);
    return [...terms].map((term) => ({ entry, term }));
  });

  const fuse = new Fuse(searchable, {
    keys: ["term"],
    threshold: 0.3,
    includeScore: true,
    ignoreLocation: true,
    minMatchCharLength: 2,
  });

  const hits = fuse.search(key);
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
