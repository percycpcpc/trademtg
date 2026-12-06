import type { CardPrice, CardPricesResponse } from "./client-types";
import { ApiError, validUuid } from "./server";

const TTL = 300_000, MAX_CACHE = 1_000;
type Entry = { price: CardPrice; expires: number };
const cache = new Map<string, Entry>();

export function normalizePriceIds(raw: string | null) {
  if (raw === null || !raw.trim()) throw new ApiError(400, "INVALID_PRICE_IDS", "Provide 1 to 75 card IDs");
  const parts = raw.split(",").map((id) => id.trim().toLowerCase());
  if (!parts.length || parts.length > 75 || parts.some((id) => !validUuid(id)))
    throw new ApiError(400, "INVALID_PRICE_IDS", "Provide 1 to 75 valid card IDs");
  const ids = [...new Set(parts)].sort();
  if (!ids.length || ids.length > 75) throw new ApiError(400, "INVALID_PRICE_IDS", "Provide 1 to 75 card IDs");
  return ids;
}

function put(id: string, price: CardPrice, now: number) {
  cache.delete(id); cache.set(id, { price, expires: now + TTL });
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
}

export async function lookupCardPrices(
  ids: string[],
  options: { fetch?: typeof fetch; now?: () => number; timeoutMs?: number } = {},
): Promise<CardPricesResponse> {
  const fetcher = options.fetch ?? fetch, now = (options.now ?? Date.now)();
  const prices: Record<string, CardPrice> = {}, missing: string[] = [];
  for (const id of ids) {
    const hit = cache.get(id);
    if (hit && hit.expires > now) { prices[id] = hit.price; continue; }
    if (hit) cache.delete(id); missing.push(id);
  }
  if (missing.length) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8_000);
    try {
      const response = await fetcher("https://api.scryfall.com/cards/collection", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "TradeMTG/1.0" },
        body: JSON.stringify({ identifiers: missing.map((id) => ({ id })) }),
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) throw new Error("upstream status");
      const body = await response.json() as any;
      if (!body || !Array.isArray(body.data)) throw new Error("malformed upstream response");
      const byId = new Map<string, any>();
      for (const card of body.data) if (typeof card?.id === "string") byId.set(card.id.toLowerCase(), card);
      for (const id of missing) {
        const card = byId.get(id);
        const price = {
          usd: typeof card?.prices?.usd === "string" ? card.prices.usd : null,
          usdFoil: typeof card?.prices?.usd_foil === "string" ? card.prices.usd_foil : null,
        };
        prices[id] = price; put(id, price, now);
      }
    } catch {
      throw new ApiError(503, "PRICE_LOOKUP_UNAVAILABLE", "Price lookup is unavailable");
    } finally { clearTimeout(timer); }
  }
  return { prices: Object.fromEntries(ids.map((id) => [id, prices[id]])) };
}

export function clearCardPriceCache() { cache.clear(); }
