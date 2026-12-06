import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./server";
import { clearCardPriceCache, lookupCardPrices, normalizePriceIds } from "./card-prices";

const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";
describe("card prices", () => {
  beforeEach(clearCardPriceCache);
  it("validates, normalizes, sorts and deduplicates IDs", () => {
    expect(normalizePriceIds(`${B},${A.toUpperCase()},${B}`)).toEqual([A, B]);
    for (const value of [null, "", "bad", Array(76).fill(A).join(",")])
      expect(() => normalizePriceIds(value)).toThrow(ApiError);
  });
  it("maps unordered results by ID and represents missing cards", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ data: [
      { id: B, prices: { usd: "2.00", usd_foil: null } },
      { id: A, prices: { usd: "1.00", usd_foil: "3.00" } },
    ] }), { status: 200 }));
    const result = await lookupCardPrices([A, B], { fetch: fetcher as any, now: () => 1 });
    expect(result.prices[A]).toEqual({ usd: "1.00", usdFoil: "3.00" });
    expect(result.prices[B]).toEqual({ usd: "2.00", usdFoil: null });
    const missing = await lookupCardPrices(["33333333-3333-4333-8333-333333333333"], { fetch: (async () => new Response(JSON.stringify({ data: [] }))) as any, now: () => 1 });
    expect(Object.values(missing.prices)[0]).toEqual({ usd: null, usdFoil: null });
  });
  it("expires cached entries and never caches failures", async () => {
    const ok = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: A, prices: { usd: "1.00" } }] })));
    await lookupCardPrices([A], { fetch: ok as any, now: () => 0 });
    await lookupCardPrices([A], { fetch: ok as any, now: () => 299_999 });
    await lookupCardPrices([A], { fetch: ok as any, now: () => 300_001 });
    expect(ok).toHaveBeenCalledTimes(2);
    clearCardPriceCache();
    const bad = vi.fn(async () => new Response("", { status: 503 }));
    await expect(lookupCardPrices([A], { fetch: bad as any })).rejects.toMatchObject({ code: "PRICE_LOOKUP_UNAVAILABLE" });
    await expect(lookupCardPrices([A], { fetch: bad as any })).rejects.toBeTruthy();
    expect(bad).toHaveBeenCalledTimes(2);
  });
});
