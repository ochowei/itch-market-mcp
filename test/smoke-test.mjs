// Smoke test: verify we can actually scrape and analyze real itch.io data
import { searchAssets, getAssetDetails } from "../build/itch-client.js";
import { computePriceStats, opportunityScore } from "../build/analysis.js";

async function main() {
  console.log("=== TEST 1: Top sellers with tag=tileset ===");
  const tilesets = await searchAssets({
    tag: "tileset",
    sort: "top-sellers",
    maxResults: 15,
  });
  console.log(`Got ${tilesets.length} results`);
  for (const item of tilesets.slice(0, 5)) {
    console.log(`  - ${item.title} | ${item.price || "?"} | by ${item.author}`);
  }

  console.log("\n=== TEST 2: Price stats for 'tileset' ===");
  const stats = computePriceStats(tilesets);
  console.log(JSON.stringify(stats, null, 2));

  console.log("\n=== TEST 3: Opportunity score ===");
  const score = opportunityScore(stats);
  console.log(`Score: ${score.score}/100`);
  for (const r of score.reasoning) console.log(`  - ${r}`);

  console.log("\n=== TEST 4: Compare tags (pixel-art vs vector vs hand-drawn) ===");
  const candidates = ["pixel-art", "vector", "hand-drawn"];
  for (const tag of candidates) {
    const items = await searchAssets({ tag, sort: "top-sellers", maxResults: 20 });
    const s = computePriceStats(items);
    const opp = opportunityScore(s);
    console.log(
      `  ${tag}: sampled=${items.length}, median=$${s.median?.toFixed(2) ?? "n/a"}, ` +
      `freeRatio=${(s.freeRatio * 100).toFixed(0)}%, score=${opp.score}`
    );
  }

  console.log("\n=== TEST 5: Get asset details (first top-seller) ===");
  if (tilesets.length > 0) {
    const details = await getAssetDetails(tilesets[0].url);
    console.log(`Title: ${details.title}`);
    console.log(`Tags: ${details.tags.join(", ")}`);
    console.log(`Price: ${details.price}`);
    console.log(`Rating: ${details.rating ?? "n/a"} (${details.ratingCount ?? "?"} ratings)`);
  }
}

main().catch(err => {
  console.error("Test failed:", err);
  process.exit(1);
});
