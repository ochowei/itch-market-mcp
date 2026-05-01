import * as cheerio from "cheerio";

const BASE_URL = "https://itch.io";
// Use a real browser UA — itch.io's CDN blocks generic bot UAs with 403.
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface AssetItem {
  id: string;
  title: string;
  url: string;
  author: string;
  authorUrl: string;
  coverUrl: string | null;
  price: string | null;  // "$5.00" or "Free" or "Name your own price"
  priceValue: number | null;  // numeric, in USD; null if free/NYOP
  shortText: string | null;
  tags: string[];
  classification: string | null;  // "assets", "game", "tool", etc.
}

export type SortOrder =
  | "top-sellers"
  | "top-rated"
  | "most-recent"
  | "newest"
  | "top"; // itch uses /top for overall popularity

export interface SearchParams {
  tag?: string;           // e.g. "pixel-art", "tileset"
  tags?: string[];        // multiple tags (intersection)
  sort?: SortOrder;
  classification?: string; // default "assets"
  maxResults?: number;     // default 30, max 90 (3 pages)
}

/**
 * Build an itch.io browse URL.
 *
 * Itch.io's CDN (Cloudflare) blocks some /sort/tag-X path combinations with 403,
 * so we use different URL shapes depending on whether a tag is present:
 *   - No tag:       /game-assets/top-sellers        (path-style sort)
 *   - With tag(s):  /game-assets/tag-X?sort=newest  (query-string sort)
 *
 * Default sort on a bare tag page is already top-sellers, so we omit ?sort=top-sellers.
 */
function buildBrowseUrl(params: SearchParams, page: number = 1): string {
  const classification = params.classification || "game-assets";
  const sort = params.sort || "top-sellers";

  const tagList: string[] = [];
  if (params.tag) tagList.push(params.tag);
  if (params.tags) tagList.push(...params.tags);

  let path = `/${classification}`;

  if (tagList.length === 0) {
    // No tag: put sort in path
    if (sort && sort !== "top") {
      path += `/${sort}`;
    }
  } else {
    // With tag(s): tag goes in path, sort goes in query string
    for (const t of tagList) {
      path += `/tag-${encodeURIComponent(t.toLowerCase().trim())}`;
    }
  }

  const url = new URL(path, BASE_URL);

  // Query-string sort for tag pages (default top-sellers needs no param)
  if (tagList.length > 0 && sort && sort !== "top-sellers" && sort !== "top") {
    url.searchParams.set("sort", sort);
  }

  if (page > 1) {
    url.searchParams.set("page", String(page));
  }

  return url.toString();
}

/**
 * Parse price text into a numeric USD value.
 * Returns null for "Free", "Name your own price", or unparseable.
 */
function parsePriceValue(priceText: string | null): number | null {
  if (!priceText) return null;
  const t = priceText.trim().toLowerCase();
  if (t === "free" || t.includes("name your own") || t === "") return null;
  // Extract first number (handles $5, $5.00, $12.99, etc.)
  const m = priceText.match(/\$?\s*(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}

/**
 * Extract the actual price from an itch.io price_tag element.
 *
 * Real HTML patterns observed:
 *   <a class="price_tag meta_tag sale" title="Pay $0 or more for this asset pack">
 *     <div class="sale_tag">-50%</div>
 *   </a>
 *   <a class="price_tag" title="$5.00">$5.00</a>
 *   <a class="price_tag" title="Pay $15.00 or more">...</a>
 *   (no price_tag at all) → free or NYOP
 *
 * The `title` attribute is the most reliable price source because
 * the visible text might just be "-50%" for sales.
 */
function extractPriceFromCell($cell: cheerio.Cheerio<any>, $: cheerio.CheerioAPI): string | null {
  const $priceTag = $cell.find(".price_tag").first();
  if ($priceTag.length === 0) return null; // free or NYOP

  const title = $priceTag.attr("title") || "";
  const text = $priceTag.text().trim();

  // Prefer the title attribute — it has the dollar figure even on sale
  if (title) {
    // "Pay $0 or more" is NYOP, not a real price
    if (/pay\s+\$0\s+or\s+more/i.test(title)) return "Name your own price";
    return title;
  }
  return text || null;
}

/**
 * Parse an itch.io browse/search page HTML into asset items.
 * itch.io uses a consistent .game_cell structure across browse pages.
 */
function parseAssetsFromHtml(html: string): AssetItem[] {
  const $ = cheerio.load(html);
  const items: AssetItem[] = [];

  $(".game_cell").each((_, el) => {
    const $cell = $(el);
    const gameId = $cell.attr("data-game_id") || "";

    // Title: .game_title is a container div. The actual link is a.title.game_link inside it.
    const $titleLink = $cell.find("a.title.game_link").first();
    const title = $titleLink.text().trim();
    const url = $titleLink.attr("href") || "";

    const $author = $cell.find(".game_author a").first();
    const author = $author.text().trim();
    const authorUrl = $author.attr("href") || "";

    const coverUrl =
      $cell.find(".game_thumb img").attr("data-lazy_src") ||
      $cell.find(".game_thumb img").attr("src") ||
      $cell.find(".game_thumb").attr("data-background_image") ||
      null;

    const priceText = extractPriceFromCell($cell, $);

    // If there's no price_tag element at all, it's either truly free or NYOP.
    // The browse page doesn't distinguish these clearly, so we mark as "Free / NYOP".
    const displayPrice = priceText ?? "Free / NYOP";

    const shortText =
      $cell.find(".game_text, .short_text").first().text().trim() || null;

    const classification =
      $cell.find(".game_genre").first().text().trim() || null;

    // Tags are not in browse cells; populated by getAssetDetails if needed.
    const tags: string[] = [];

    if (gameId && title && url) {
      items.push({
        id: gameId,
        title,
        url: url.startsWith("http") ? url : `${BASE_URL}${url}`,
        author,
        authorUrl: authorUrl.startsWith("http")
          ? authorUrl
          : `${BASE_URL}${authorUrl}`,
        coverUrl,
        price: displayPrice,
        priceValue: parsePriceValue(priceText),
        shortText,
        tags,
        classification,
      });
    }
  });

  return items;
}

// Throttle state: keep at least MIN_DELAY_MS between consecutive requests.
// itch.io behind Cloudflare will return 503 if we go too fast.
const MIN_DELAY_MS = 800;
let lastRequestAt = 0;

async function throttle(): Promise<void> {
  const now = Date.now();
  const wait = MIN_DELAY_MS - (now - lastRequestAt);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequestAt = Date.now();
}

async function fetchHtml(url: string, retries = 2): Promise<string> {
  await throttle();
  const res = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      "Accept":
        "text/html,application/xhtml+xml,application/xml;q=0.9," +
        "image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
      "Sec-Fetch-User": "?1",
      "Upgrade-Insecure-Requests": "1",
    },
  });

  // Retry on 503 (CF rate limit) with exponential backoff
  if (res.status === 503 && retries > 0) {
    const backoff = (3 - retries) * 2000 + 1000;
    await new Promise((r) => setTimeout(r, backoff));
    return fetchHtml(url, retries - 1);
  }

  if (!res.ok) {
    throw new Error(
      `Itch.io request failed: ${res.status} ${res.statusText} (${url})`
    );
  }
  return await res.text();
}

export async function searchAssets(params: SearchParams): Promise<AssetItem[]> {
  const maxResults = Math.min(params.maxResults || 30, 90);
  const results: AssetItem[] = [];
  const perPage = 30; // itch.io renders ~30 cells per browse page
  const pagesNeeded = Math.ceil(maxResults / perPage);

  for (let page = 1; page <= pagesNeeded; page++) {
    const url = buildBrowseUrl(params, page);
    const html = await fetchHtml(url);
    const pageItems = parseAssetsFromHtml(html);
    if (pageItems.length === 0) break; // no more results
    results.push(...pageItems);
    if (results.length >= maxResults) break;
  }

  return results.slice(0, maxResults);
}

export interface AssetDetails extends AssetItem {
  description: string | null;
  tags: string[];      // full tag list from detail page
  rating: number | null;      // average rating (0-5) if shown
  ratingCount: number | null; // number of ratings
  updatedAt: string | null;   // e.g. "5 days ago" or an ISO date
  publishedAt: string | null;
  platforms: string[]; // ["windows", "mac", "linux", "web", ...]
}

export async function getAssetDetails(assetUrl: string): Promise<AssetDetails> {
  const html = await fetchHtml(assetUrl);
  const $ = cheerio.load(html);

  const title = $("h1.game_title").text().trim() || $("h1").first().text().trim();
  const author = $(".game_author a, .credits_toggle_row a").first().text().trim();
  const authorUrl = $(".game_author a, .credits_toggle_row a").first().attr("href") || "";

  const description = $(".formatted_description, .user_formatted").first().text().trim() || null;

  // Tags are in the "More information" box as links to /game-assets/tag-X
  const tags: string[] = [];
  $('a[href*="/tag-"]').each((_, el) => {
    const href = $(el).attr("href") || "";
    const m = href.match(/\/tag-([^/?]+)/);
    if (m) {
      const tag = decodeURIComponent(m[1]);
      if (!tags.includes(tag)) tags.push(tag);
    }
  });

  // Price: on detail page, in .buy_row or "Download Now"/"$X.XX"
  let priceText: string | null = null;
  const $buyRow = $(".buy_row .buy_btn, .buy_row").first();
  if ($buyRow.length > 0) {
    const buyText = $buyRow.text();
    const m = buyText.match(/\$\s*\d+(?:\.\d+)?/);
    if (m) priceText = m[0].replace(/\s/g, "");
  }
  if (!priceText) {
    const bodyText = $("body").text();
    const m = bodyText.match(/\$\s*\d+(?:\.\d+)?/);
    if (m) priceText = m[0].replace(/\s/g, "");
  }

  // Rating: itch renders rating in meta or visible stats
  let rating: number | null = null;
  let ratingCount: number | null = null;
  const ratingVal = $('[itemprop="ratingValue"]').attr("content") || $('[itemprop="ratingValue"]').text();
  if (ratingVal) rating = parseFloat(ratingVal) || null;
  const ratingCountText = $('[itemprop="ratingCount"]').attr("content") || $('[itemprop="ratingCount"]').text();
  if (ratingCountText) ratingCount = parseInt(ratingCountText, 10) || null;

  // Info table rows (Published, Updated, Platforms, etc.)
  const info: Record<string, string> = {};
  $(".game_info_panel_widget tr, .more_information tr").each((_, row) => {
    const $row = $(row);
    const label = $row.find("td").first().text().trim().toLowerCase();
    const value = $row.find("td").last().text().trim();
    if (label && value) info[label] = value;
  });

  const platforms: string[] = [];
  if (info["platforms"]) {
    for (const p of ["windows", "macos", "mac", "linux", "android", "ios", "web", "html5"]) {
      if (info["platforms"].toLowerCase().includes(p)) {
        platforms.push(p === "mac" ? "macos" : p);
      }
    }
  }

  const coverUrl =
    $('meta[property="og:image"]').attr("content") ||
    $(".game_thumb img").attr("src") ||
    null;

  // Extract game_id from URL metadata if possible
  const id = $('meta[name="itch:game_id"]').attr("content") || "";

  return {
    id,
    title,
    url: assetUrl,
    author,
    authorUrl: authorUrl.startsWith("http") ? authorUrl : `${BASE_URL}${authorUrl}`,
    coverUrl,
    price: priceText,
    priceValue: parsePriceValue(priceText),
    shortText: $('meta[name="description"]').attr("content") || null,
    description,
    tags,
    classification: "game-assets",
    rating,
    ratingCount,
    updatedAt: info["updated"] || info["published"] || null,
    publishedAt: info["published"] || null,
    platforms,
  };
}

/**
 * Get the total number of assets tagged with a given tag.
 * Used for competition density analysis.
 * We check the browse page and look for the total-count indicator, or count results.
 */
export async function getTagCompetitionStats(tag: string, classification = "game-assets"): Promise<{
  tag: string;
  url: string;
  sampledCount: number;
  freeCount: number;
  paidCount: number;
  prices: number[];
}> {
  const url = buildBrowseUrl({ tag, classification, sort: "top-sellers" });
  const html = await fetchHtml(url);
  const items = parseAssetsFromHtml(html);

  const prices: number[] = [];
  let free = 0;
  let paid = 0;
  for (const it of items) {
    if (it.priceValue && it.priceValue > 0) {
      prices.push(it.priceValue);
      paid++;
    } else {
      free++;
    }
  }

  return {
    tag,
    url,
    sampledCount: items.length,
    freeCount: free,
    paidCount: paid,
    prices,
  };
}
