import type { AssetItem } from "./itch-client.js";

export interface PriceStats {
  count: number;
  min: number | null;
  max: number | null;
  median: number | null;
  mean: number | null;
  p25: number | null;
  p75: number | null;
  freeRatio: number;  // 0-1
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function computePriceStats(items: AssetItem[]): PriceStats {
  const priced = items
    .map(i => i.priceValue)
    .filter((v): v is number => v !== null && v > 0)
    .sort((a, b) => a - b);

  const total = items.length;
  const freeCount = items.filter(i => i.priceValue === null || i.priceValue === 0).length;

  if (priced.length === 0) {
    return {
      count: total,
      min: null, max: null, median: null, mean: null, p25: null, p75: null,
      freeRatio: total > 0 ? freeCount / total : 0,
    };
  }

  const sum = priced.reduce((a, b) => a + b, 0);
  return {
    count: total,
    min: priced[0],
    max: priced[priced.length - 1],
    median: percentile(priced, 0.5),
    mean: sum / priced.length,
    p25: percentile(priced, 0.25),
    p75: percentile(priced, 0.75),
    freeRatio: total > 0 ? freeCount / total : 0,
  };
}

export interface TagComparison {
  tag: string;
  sampledCount: number;
  topSellerPrice: PriceStats;
  notes: string[];
}

/**
 * Simple opportunity score:
 *   higher = potentially more opportunity
 *
 * Factors considered (all based on top-sellers sample):
 *  - Fewer paid items in top sellers → less established competition (+)
 *  - Higher median price in top sellers → buyers willing to pay (+)
 *  - Very high free ratio → market expects free, bad for monetization (−)
 *
 * This is a heuristic, not a prediction. Use it to rank candidates
 * for deeper manual investigation, not as a final answer.
 */
export function opportunityScore(stats: PriceStats): {
  score: number;
  reasoning: string[];
} {
  const reasoning: string[] = [];
  let score = 50; // neutral baseline

  if (stats.count === 0) {
    return { score: 0, reasoning: ["No data sampled"] };
  }

  // Paid item willingness
  if (stats.median !== null) {
    if (stats.median >= 10) {
      score += 20;
      reasoning.push(`Median top-seller price $${stats.median.toFixed(2)} — buyers comfortable paying premium`);
    } else if (stats.median >= 5) {
      score += 10;
      reasoning.push(`Median top-seller price $${stats.median.toFixed(2)} — healthy paid market`);
    } else if (stats.median < 3) {
      score -= 10;
      reasoning.push(`Median top-seller price $${stats.median.toFixed(2)} — price-compressed market`);
    }
  }

  // Free ratio
  if (stats.freeRatio > 0.7) {
    score -= 25;
    reasoning.push(`${(stats.freeRatio * 100).toFixed(0)}% of top items are free — market expects free content`);
  } else if (stats.freeRatio > 0.4) {
    score -= 10;
    reasoning.push(`${(stats.freeRatio * 100).toFixed(0)}% free in top sample — monetization is harder`);
  } else if (stats.freeRatio < 0.2) {
    score += 10;
    reasoning.push(`Only ${(stats.freeRatio * 100).toFixed(0)}% free — paid market is active`);
  }

  // Price spread (wider spread = room for positioning)
  if (stats.p25 !== null && stats.p75 !== null) {
    const spread = stats.p75 - stats.p25;
    if (spread >= 10) {
      score += 5;
      reasoning.push(`Price spread $${stats.p25.toFixed(2)}–$${stats.p75.toFixed(2)} — room for positioning`);
    }
  }

  score = Math.max(0, Math.min(100, score));
  return { score, reasoning };
}

/**
 * Deduplicate items by id (useful when merging searches).
 */
export function dedupeAssets(items: AssetItem[]): AssetItem[] {
  const seen = new Set<string>();
  const out: AssetItem[] = [];
  for (const it of items) {
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
  }
  return out;
}
