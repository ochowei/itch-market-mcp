# itch-market-mcp

An MCP (Model Context Protocol) server for **Itch.io game-asset market research**.
Lets Claude (or any MCP-compatible client) analyze the itch.io game-asset marketplace
to find opportunities — top-selling categories, price distributions, and niche comparison.

Not a generic itch.io API wrapper. Built specifically for creators who want to decide
**what 2D game assets are worth making and selling**.

## What it does

Seven tools your LLM can call:

| Tool | What it answers |
|---|---|
| `search_assets` | "Show me assets tagged X, sorted by Y" |
| `get_top_sellers` | "What's actually selling in category X right now?" |
| `get_new_releases` | "How fast is category X being saturated?" |
| `get_asset_details` | "Tell me everything about this specific top seller" |
| `analyze_price_distribution` | "What's the right price point for a tileset pack?" |
| `compare_tags` | "Pixel-art vs vector vs hand-drawn — which niche looks best?" |
| `opportunity_scan` | "Rank these 8 candidate niches for me" |

Typical workflow:
1. `opportunity_scan` across 6-8 candidate tags to find the top 2
2. `analyze_price_distribution` on each finalist to find the pricing sweet spot
3. `get_top_sellers` to study the specific competitors
4. `get_asset_details` on the top 3 to understand what makes them work

## Installation

```bash
# Clone/download, then:
npm install
npm run build
```

Then add to your Claude Desktop config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "itch-market": {
      "command": "node",
      "args": ["/absolute/path/to/itch-market-mcp/build/index.js"]
    }
  }
}
```

Restart Claude Desktop. The tools should appear in the MCP tools panel.

## Example prompts

Once installed, try these in Claude:

- *"Use itch-market to compare 'pixel-art', 'vector', and 'hand-drawn' tilesets. Which has the healthiest paid market?"*
- *"Run opportunity_scan on: cozy, farm, cyberpunk, isometric, top-down, sidescroller, platformer, gui. Rank them."*
- *"Analyze price distribution for 'character' assets. What's the 75th percentile price?"*
- *"Get the top 10 sellers tagged 'tileset'. Then fetch details for the top 3 and summarize what they have in common."*

## How it works

Itch.io's server-side API is purchase/account-oriented (not built for market search).
So this MCP reads the **public browse pages** — which itch.io serves openly and allows
scraping of. Pages like `https://itch.io/game-assets/tag-tileset` are the same data
that any browser sees.

Key implementation notes:
- Requests are throttled to at least 800ms apart to stay polite with Cloudflare
- On 503 (rate limit), requests retry with exponential backoff
- URL structure varies: `/game-assets/top-sellers` (path-style) when no tag,
  `/game-assets/tag-X?sort=newest` (query-style) when tagged — Cloudflare 403s
  the `/sort/tag-X` combination

## Opportunity score

`opportunity_score` is a **heuristic**, not a prediction. It adjusts a neutral
baseline of 50 based on:

- Median top-seller price: ≥$10 → +20, ≥$5 → +10, <$3 → −10
- Free/NYOP ratio: >70% → −25, >40% → −10, <20% → +10
- Price spread (p75−p25) ≥ $10 → +5

Scores over 60 = worth deeper investigation. Under 30 = probably a tough market.
Do not treat these as final answers — they're starting points for manual research.

## Limitations

- Only reads public browse data. Cannot see actual sales numbers (itch.io doesn't
  expose those). "Top sellers" ranking comes from itch.io's own signal.
- Tag detection relies on itch.io's HTML structure. If itch.io redesigns, the
  parser will break. Selectors are in `src/itch-client.ts` and are easy to update.
- Throttling means large scans (12 tags × 30 results = 12 requests) take ~15 seconds.
  This is intentional — don't bypass it or you'll get 503'd.
- Only covers itch.io. Unity Asset Store, Fab, GameDev Market all need separate
  integrations (Unity has no official publisher API, Fab has no search API yet).

## Extending

The parser functions in `src/itch-client.ts` are small and self-contained.
If you want to add features:

- **Tag auto-suggest**: fetch `https://itch.io/game-assets/tags` and parse the
  tag cloud for frequency signals
- **Author tracking**: `getAuthorStats(authorUrl)` — look at a successful seller's
  page to see their full catalog and avg price
- **Time series**: persist scan results to SQLite, re-run weekly, compute
  new-upload velocity per tag

## License

MIT
