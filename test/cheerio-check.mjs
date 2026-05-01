import * as cheerio from "cheerio";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const r = await fetch("https://itch.io/game-assets/tag-tileset", {
  headers: { "User-Agent": UA },
});
const html = await r.text();
const $ = cheerio.load(html);

console.log(".game_cell count:", $(".game_cell").length);
console.log("[data-game_id] count:", $("[data-game_id]").length);

const first = $(".game_cell").first();
console.log("\nFirst cell attributes:");
console.log("  data-game_id:", first.attr("data-game_id"));
console.log("  class:", first.attr("class"));

const title = first.find(".game_title a.title.game_link").first();
console.log("\nTitle element found:", title.length > 0);
console.log("  text:", title.text().trim());
console.log("  href:", title.attr("href"));

const author = first.find(".game_author a").first();
console.log("\nAuthor:", author.text().trim(), "|", author.attr("href"));

// Price handling
console.log("\n.price_value:", first.find(".price_value").length);
console.log(".price_tag:", first.find(".price_tag").length);
console.log(".sale_tag:", first.find(".sale_tag").length);
const priceTag = first.find(".price_tag").first();
if (priceTag.length) {
  console.log("  price_tag title:", priceTag.attr("title"));
  console.log("  sale_tag text:", priceTag.find(".sale_tag").text());
}
