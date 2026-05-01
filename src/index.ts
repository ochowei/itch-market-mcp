#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import {
  searchAssets,
  getAssetDetails,
  getTagCompetitionStats,
  type SortOrder,
} from "./itch-client.js";
import {
  computePriceStats,
  opportunityScore,
} from "./analysis.js";

// -------- Tool schemas (Zod) --------

const SortSchema = z
  .enum(["top-sellers", "top-rated", "most-recent", "newest", "top"])
  .default("top-sellers");

const SearchAssetsInput = z.object({
  tag: z.string().optional().describe(
    "Single itch.io tag, e.g. 'pixel-art', 'tileset', 'characters'. " +
    "Use lowercase and hyphens. See https://itch.io/game-assets/tags for valid tags."
  ),
  tags: z.array(z.string()).optional().describe(
    "Multiple tags (intersection). All tags must match. E.g. ['pixel-art', 'tileset']."
  ),
  sort: SortSchema.describe(
    "Sort order. 'top-sellers' = best-selling (default), 'top-rated' = highest rated, " +
    "'most-recent' / 'newest' = latest uploads."
  ),
  classification: z.string().default("game-assets").describe(
    "Itch.io classification. Usually 'game-assets'. Other options: 'tools', 'games'."
  ),
  maxResults: z.number().int().min(1).max(90).default(30).describe(
    "How many assets to return (max 90 = 3 pages of browse results)."
  ),
});

const GetTopSellersInput = z.object({
  tag: z.string().optional().describe("Optional tag filter."),
  maxResults: z.number().int().min(1).max(90).default(30),
});

const GetNewReleasesInput = z.object({
  tag: z.string().optional().describe("Optional tag filter."),
  maxResults: z.number().int().min(1).max(90).default(30),
});

const GetAssetDetailsInput = z.object({
  url: z.string().url().describe(
    "Full itch.io asset URL, e.g. 'https://user.itch.io/my-asset-pack'."
  ),
});

const AnalyzePriceDistributionInput = z.object({
  tag: z.string().describe("Tag to analyze, e.g. 'tileset'."),
  sort: SortSchema.describe("Which sample to analyze (default top-sellers)."),
  maxResults: z.number().int().min(10).max(90).default(60),
});

const CompareTagsInput = z.object({
  tags: z.array(z.string()).min(2).max(8).describe(
    "List of 2-8 tags to compare side by side. E.g. ['pixel-art', 'vector', 'hand-drawn']."
  ),
  sampleSize: z.number().int().min(10).max(60).default(30).describe(
    "How many top sellers to sample per tag for the comparison."
  ),
});

const OpportunityScanInput = z.object({
  tags: z.array(z.string()).min(1).max(12).describe(
    "Candidate tags to score for market opportunity. Returns a ranked list."
  ),
  sampleSize: z.number().int().min(10).max(60).default(30),
});

// -------- Server setup --------

const server = new Server(
  {
    name: "itch-market-mcp",
    version: "0.1.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

const tools: Tool[] = [
  {
    name: "search_assets",
    description:
      "Search itch.io game assets by tag(s) and sort order. Returns a list of assets " +
      "with title, author, price, and cover URL. Use this as the primary discovery tool " +
      "for browsing the market.",
    inputSchema: {
      type: "object",
      properties: {
        tag: { type: "string", description: "Single tag, e.g. 'pixel-art'" },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Multiple tags (intersection). All must match.",
        },
        sort: {
          type: "string",
          enum: ["top-sellers", "top-rated", "most-recent", "newest", "top"],
          default: "top-sellers",
        },
        classification: { type: "string", default: "game-assets" },
        maxResults: { type: "number", minimum: 1, maximum: 90, default: 30 },
      },
    },
  },
  {
    name: "get_top_sellers",
    description:
      "Get the current top-selling assets, optionally filtered by tag. Shortcut for " +
      "search_assets with sort='top-sellers'. Use this to see what's actually making money.",
    inputSchema: {
      type: "object",
      properties: {
        tag: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 90, default: 30 },
      },
    },
  },
  {
    name: "get_new_releases",
    description:
      "Get the newest asset uploads, optionally filtered by tag. Use this to gauge how " +
      "fast a category is being saturated — high new-upload rate means rising competition.",
    inputSchema: {
      type: "object",
      properties: {
        tag: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 90, default: 30 },
      },
    },
  },
  {
    name: "get_asset_details",
    description:
      "Fetch detailed info for a single asset: full description, all tags, rating, " +
      "platforms, price. Use this to study specific top sellers and understand why they work.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full itch.io asset URL" },
      },
      required: ["url"],
    },
  },
  {
    name: "analyze_price_distribution",
    description:
      "Analyze the price distribution of top sellers in a category. Returns min/max/median/" +
      "mean/quartiles + the share of free items. Use this to find the right price point " +
      "for a new asset.",
    inputSchema: {
      type: "object",
      properties: {
        tag: { type: "string" },
        sort: {
          type: "string",
          enum: ["top-sellers", "top-rated", "most-recent", "newest", "top"],
          default: "top-sellers",
        },
        maxResults: { type: "number", minimum: 10, maximum: 90, default: 60 },
      },
      required: ["tag"],
    },
  },
  {
    name: "compare_tags",
    description:
      "Compare 2-8 tags side by side: price stats + opportunity score for each. Use this " +
      "to decide between candidate niches. E.g. compare ['pixel-art-tileset', 'vector-tileset'].",
    inputSchema: {
      type: "object",
      properties: {
        tags: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 8 },
        sampleSize: { type: "number", minimum: 10, maximum: 60, default: 30 },
      },
      required: ["tags"],
    },
  },
  {
    name: "opportunity_scan",
    description:
      "Score a list of candidate tags for market opportunity (0-100) and return them ranked. " +
      "Scoring is heuristic — based on price levels, free ratio, and spread in the top-sellers " +
      "sample. Treat results as signal for further investigation, not a final answer.",
    inputSchema: {
      type: "object",
      properties: {
        tags: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 12 },
        sampleSize: { type: "number", minimum: 10, maximum: 60, default: 30 },
      },
      required: ["tags"],
    },
  },
];

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

// -------- Tool handler --------

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "search_assets": {
        const input = SearchAssetsInput.parse(args);
        const results = await searchAssets({
          tag: input.tag,
          tags: input.tags,
          sort: input.sort as SortOrder,
          classification: input.classification,
          maxResults: input.maxResults,
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  query: input,
                  count: results.length,
                  results,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case "get_top_sellers": {
        const input = GetTopSellersInput.parse(args);
        const results = await searchAssets({
          tag: input.tag,
          sort: "top-sellers",
          maxResults: input.maxResults,
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { tag: input.tag || "(all)", count: results.length, results },
                null, 2
              ),
            },
          ],
        };
      }

      case "get_new_releases": {
        const input = GetNewReleasesInput.parse(args);
        const results = await searchAssets({
          tag: input.tag,
          sort: "newest",
          maxResults: input.maxResults,
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { tag: input.tag || "(all)", count: results.length, results },
                null, 2
              ),
            },
          ],
        };
      }

      case "get_asset_details": {
        const input = GetAssetDetailsInput.parse(args);
        const details = await getAssetDetails(input.url);
        return {
          content: [{ type: "text", text: JSON.stringify(details, null, 2) }],
        };
      }

      case "analyze_price_distribution": {
        const input = AnalyzePriceDistributionInput.parse(args);
        const items = await searchAssets({
          tag: input.tag,
          sort: input.sort as SortOrder,
          maxResults: input.maxResults,
        });
        const stats = computePriceStats(items);
        const score = opportunityScore(stats);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  tag: input.tag,
                  sort: input.sort,
                  sampledCount: items.length,
                  priceStats: stats,
                  opportunityScore: score.score,
                  opportunityReasoning: score.reasoning,
                  sampleTitles: items.slice(0, 10).map(i => ({
                    title: i.title,
                    price: i.price,
                    url: i.url,
                  })),
                },
                null, 2
              ),
            },
          ],
        };
      }

      case "compare_tags": {
        const input = CompareTagsInput.parse(args);
        const comparisons = await Promise.all(
          input.tags.map(async (tag) => {
            const items = await searchAssets({
              tag,
              sort: "top-sellers",
              maxResults: input.sampleSize,
            });
            const stats = computePriceStats(items);
            const score = opportunityScore(stats);
            return {
              tag,
              sampledCount: items.length,
              priceStats: stats,
              opportunityScore: score.score,
              reasoning: score.reasoning,
            };
          })
        );

        // Sort by opportunity score desc
        comparisons.sort((a, b) => b.opportunityScore - a.opportunityScore);

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ comparisons }, null, 2),
            },
          ],
        };
      }

      case "opportunity_scan": {
        const input = OpportunityScanInput.parse(args);
        const scored = await Promise.all(
          input.tags.map(async (tag) => {
            try {
              const items = await searchAssets({
                tag,
                sort: "top-sellers",
                maxResults: input.sampleSize,
              });
              const stats = computePriceStats(items);
              const s = opportunityScore(stats);
              return {
                tag,
                score: s.score,
                reasoning: s.reasoning,
                sampledCount: items.length,
                medianPrice: stats.median,
                freeRatio: stats.freeRatio,
              };
            } catch (err) {
              return {
                tag,
                score: 0,
                reasoning: [`Error: ${err instanceof Error ? err.message : String(err)}`],
                sampledCount: 0,
                medianPrice: null,
                freeRatio: null,
              };
            }
          })
        );

        scored.sort((a, b) => b.score - a.score);

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ranked: scored,
                  summary:
                    "Higher score = potentially more opportunity. Use this as a starting " +
                    "point for deeper investigation, not a final answer. Scores are based on " +
                    "price level, free ratio, and spread in the top-sellers sample only.",
                },
                null, 2
              ),
            },
          ],
        };
      }

      default:
        return {
          content: [{ type: "text", text: `Unknown tool: ${name}` }],
          isError: true,
        };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: `Error in ${name}: ${message}` }],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("itch-market-mcp running on stdio");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
