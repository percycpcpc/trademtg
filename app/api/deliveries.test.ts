import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "../../lib/server";
import { clearCardPriceCache } from "../../lib/card-prices";
import { GET } from "./[...path]/route";

const MEMBER = "11111111-1111-4111-8111-111111111111";
describe("deliveries and price API", () => {
  afterEach(() => { vi.restoreAllMocks(); clearCardPriceCache(); });
  it("adds reference printing fields to delivery DTOs", async () => {
    vi.spyOn(db.member, "findUnique").mockResolvedValue({ id: MEMBER } as any);
    vi.spyOn(db.offer, "findMany").mockResolvedValue([{ id: "offer", wantId: "want", qty: 2, finish: "foil", updatedAt: new Date(0), want: { scryfallId: MEMBER, anyVersion: true, cardName: "Card", imageUrl: null, setCode: "set", collectorNo: "1", member: { id: MEMBER, name: "Buyer", color: "blue" } } }] as any);
    const response = await GET(new NextRequest(`http://local/api/members/${MEMBER}/deliveries`), { params: Promise.resolve({ path: ["members", MEMBER, "deliveries"] }) });
    expect(await response.json()).toMatchObject({ deliveries: [{ scryfallId: MEMBER, anyVersion: true }] });
  });
  it("serves the prices contract and cache headers through the proxy", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [{ id: MEMBER, prices: { usd: "1.00", usd_foil: null } }] }))));
    const response = await GET(new NextRequest(`http://local/api/cards/prices?ids=${MEMBER}`), { params: Promise.resolve({ path: ["cards", "prices"] }) });
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(await response.json()).toEqual({ prices: { [MEMBER]: { usd: "1.00", usdFoil: null } } });
  });
  it("rejects invalid IDs with no-store", async () => {
    const response = await GET(new NextRequest("http://local/api/cards/prices?ids=bad"), { params: Promise.resolve({ path: ["cards", "prices"] }) });
    expect(response.status).toBe(400); expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_PRICE_IDS" } });
  });
});
