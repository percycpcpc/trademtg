import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import type { List, Want } from "../lib/client-types";
import { db } from "../lib/server";
import { GET } from "./api/[...path]/route";
import { GalleryApp } from "./ui";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

const MEMBER_ID = "11111111-1111-4111-8111-111111111111";
const ALICE_ID = "22222222-2222-4222-8222-222222222222";
const BOB_ID = "33333333-3333-4333-8333-333333333333";

const want = (overrides: Partial<Want> = {}): Want => ({
  id: "want-1",
  scryfallId: "scry-1",
  cardName: "Lightning Bolt",
  imageUrl: null,
  setCode: "lea",
  collectorNo: "161",
  rarity: "common",
  colors: ["R"],
  typeLine: "Instant",
  qty: 2,
  foilPref: "either",
  anyVersion: false,
  printings: [],
  targetPriceHkd: null,
  offers: [],
  coveredQty: 0,
  remainingQty: 2,
  ...overrides,
});

const list = (overrides: Partial<List> = {}): List => ({
  member: { id: MEMBER_ID, name: "Percy", color: "blue", revision: 1 },
  wants: [want()],
  unresolvedImports: [],
  total: { remainingCopies: 2, openOffers: 0 },
  ...overrides,
});

const memberFixture = () => ({
  id: MEMBER_ID,
  name: "Percy",
  color: "blue",
  revision: 1,
  wants: [
    {
      id: "want-1",
      scryfallId: "scry-1",
      cardName: "Lightning Bolt",
      imageUrl: null,
      setCode: "lea",
      collectorNo: "161",
      rarity: "common",
      colors: ["R"],
      typeLine: "Instant",
      qty: 2,
      foilPref: "either",
      anyVersion: false,
      targetPriceHkd: null,
      offers: [
        {
          id: "offer-1",
          wantId: "want-1",
          offererId: ALICE_ID,
          offerer: { id: ALICE_ID, name: "Alice", color: "#173BDB" },
          qty: 2,
          finish: "non-foil",
          status: "open",
          createdAt: new Date("2026-12-01T00:00:00Z"),
          updatedAt: new Date("2026-12-01T00:00:00Z"),
        },
      ],
      printings: [],
    },
    {
      id: "want-2",
      scryfallId: "scry-2",
      cardName: "Counterspell",
      imageUrl: null,
      setCode: "mh2",
      collectorNo: "10",
      rarity: "uncommon",
      colors: ["U"],
      typeLine: "Instant",
      qty: 1,
      foilPref: "either",
      anyVersion: true,
      targetPriceHkd: null,
      offers: [
        {
          id: "offer-2",
          wantId: "want-2",
          offererId: BOB_ID,
          offerer: { id: BOB_ID, name: "Bob", color: "#006B60" },
          qty: 1,
          finish: "foil",
          status: "withdrawn",
          createdAt: new Date("2026-12-01T00:00:00Z"),
          updatedAt: new Date("2026-12-01T00:00:00Z"),
        },
      ],
      printings: [],
    },
    {
      id: "want-3",
      scryfallId: "scry-3",
      cardName: "Ancestral Recall",
      imageUrl: null,
      setCode: "lea",
      collectorNo: "48",
      rarity: "rare",
      colors: ["U"],
      typeLine: "Instant",
      qty: 1,
      foilPref: "either",
      anyVersion: false,
      targetPriceHkd: null,
      offers: [
        {
          id: "offer-3",
          wantId: "want-3",
          offererId: ALICE_ID,
          offerer: { id: ALICE_ID, name: "Alice", color: "#173BDB" },
          qty: 1,
          finish: "non-foil",
          status: "open",
          createdAt: new Date("2026-12-01T00:00:00Z"),
          updatedAt: new Date("2026-12-01T00:00:00Z"),
        },
      ],
      printings: [],
    },
  ],
  imports: [],
});

describe("wantlist export visibility", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows Export .txt button to a signed-out / non-owner viewer without owner edit controls", () => {
    const html = renderToStaticMarkup(<GalleryApp initial={list()} />);
    expect(html).toContain("<button");
    expect(html).toContain("Export .txt");
    expect(html).not.toContain("disabled");
    expect(html).not.toContain("Import list");
    expect(html).not.toContain("Add one card");
  });

  it("disables Export .txt when the wantlist is empty", () => {
    const html = renderToStaticMarkup(
      <GalleryApp
        initial={list({ wants: [], total: { remainingCopies: 0, openOffers: 0 } })}
      />,
    );
    expect(html).toContain("Export .txt");
    expect(html).toContain('disabled=""');
    expect(html).toContain("Add or match a card before exporting.");
    expect(html).not.toContain("Import list");
  });
});

describe("wantlist export API", () => {
  afterEach(() => vi.restoreAllMocks());

  it("serves the default export endpoint backwards-compatibly without an actor parameter", async () => {
    vi.spyOn(db.member, "findUnique").mockResolvedValue({
      ...memberFixture(),
      wants: memberFixture().wants.slice(0, 2),
    } as any);

    const response = await GET(
      new NextRequest(`http://local/api/members/${MEMBER_ID}/export`),
      { params: Promise.resolve({ path: ["members", MEMBER_ID, "export"] }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(response.headers.get("content-disposition")).toContain("Percy-wants.txt");
    expect(await response.text()).toBe(
      "2 Lightning Bolt (LEA)\n1 Counterspell\n# 0 unresolved line(s) excluded\n",
    );
  });

  it("filters unoffered wants and sorts by name without comment trailers", async () => {
    vi.spyOn(db.member, "findUnique").mockResolvedValue(memberFixture() as any);

    const response = await GET(
      new NextRequest(
        `http://local/api/members/${MEMBER_ID}/export?filter=unoffered&sort=name`,
      ),
      { params: Promise.resolve({ path: ["members", MEMBER_ID, "export"] }) },
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("1 Counterspell\n");
  });

  it("filters by offerer UUID and sorts by set and numeric collector number", async () => {
    vi.spyOn(db.member, "findUnique").mockResolvedValue(memberFixture() as any);

    const response = await GET(
      new NextRequest(
        `http://local/api/members/${MEMBER_ID}/export?filter=offerer&offerer=${ALICE_ID}&sort=set`,
      ),
      { params: Promise.resolve({ path: ["members", MEMBER_ID, "export"] }) },
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      "1 Ancestral Recall (LEA)\n2 Lightning Bolt (LEA)\n",
    );
  });

  it("applies filter and sort to format=json responses", async () => {
    vi.spyOn(db.member, "findUnique").mockResolvedValue(memberFixture() as any);

    const response = await GET(
      new NextRequest(
        `http://local/api/members/${MEMBER_ID}/export?format=json&filter=offerer&offerer=${ALICE_ID}&sort=name`,
      ),
      { params: Promise.resolve({ path: ["members", MEMBER_ID, "export"] }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.wants).toEqual([
      { name: "Ancestral Recall", qty: 1, scryfallId: "scry-3" },
      { name: "Lightning Bolt", qty: 2, scryfallId: "scry-1" },
    ]);
    expect(body.unresolved).toEqual([]);
  });

  it("returns 400 on invalid offerer UUID, filter, or sort", async () => {
    const badOfferer = await GET(
      new NextRequest(
        `http://local/api/members/${MEMBER_ID}/export?filter=offerer&offerer=not-a-uuid`,
      ),
      { params: Promise.resolve({ path: ["members", MEMBER_ID, "export"] }) },
    );
    expect(badOfferer.status).toBe(400);
    expect((await badOfferer.json()).code).toBe("INVALID_ID");

    const badFilter = await GET(
      new NextRequest(`http://local/api/members/${MEMBER_ID}/export?filter=invalid`),
      { params: Promise.resolve({ path: ["members", MEMBER_ID, "export"] }) },
    );
    expect(badFilter.status).toBe(400);
    expect((await badFilter.json()).code).toBe("INVALID_EXPORT_FILTER");

    const badSort = await GET(
      new NextRequest(`http://local/api/members/${MEMBER_ID}/export?sort=unknown`),
      { params: Promise.resolve({ path: ["members", MEMBER_ID, "export"] }) },
    );
    expect(badSort.status).toBe(400);
    expect((await badSort.json()).code).toBe("INVALID_EXPORT_SORT");
  });
});

describe("/api/cards/prints", () => {
  afterEach(() => vi.restoreAllMocks());

  it("returns setName and follows Scryfall next_page pagination up to 3 pages", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            has_more: true,
            next_page: "https://api.scryfall.com/cards/search?page=2",
            data: [
              {
                id: "p1",
                name: "Lightning Bolt",
                set: "lea",
                set_name: "Limited Edition Alpha",
                collector_number: "161",
                rarity: "common",
                released_at: "1993-08-05",
                finishes: ["nonfoil"],
                colors: ["R"],
                type_line: "Instant",
                image_uris: { normal: "https://img/p1.jpg" },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            has_more: true,
            next_page: "https://api.scryfall.com/cards/search?page=3",
            data: [
              {
                id: "p2",
                name: "Lightning Bolt",
                set: "m11",
                set_name: "Magic 2011",
                collector_number: "149",
                rarity: "common",
                released_at: "2010-07-16",
                finishes: ["nonfoil", "foil"],
                colors: ["R"],
                type_line: "Instant",
                image_uris: { normal: "https://img/p2.jpg" },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            has_more: true,
            next_page: "https://api.scryfall.com/cards/search?page=4",
            data: [
              {
                id: "p3",
                name: "Lightning Bolt",
                set: "2x2",
                set_name: "Double Masters 2022",
                collector_number: "117",
                rarity: "uncommon",
                released_at: "2022-07-08",
                finishes: ["nonfoil", "foil"],
                colors: ["R"],
                type_line: "Instant",
                image_uris: { normal: "https://img/p3.jpg" },
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const response = await GET(
      new NextRequest("http://local/api/cards/prints?name=Lightning%20Bolt"),
      { params: Promise.resolve({ path: ["cards", "prints"] }) },
    );
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const body = await response.json();
    expect(body.prints).toHaveLength(3);
    expect(body.prints[0]).toMatchObject({
      scryfallId: "p1",
      setCode: "lea",
      setName: "Limited Edition Alpha",
      collectorNo: "161",
      releasedAt: "1993-08-05",
      finishes: ["nonfoil"],
    });
    expect(body.prints[1].setName).toBe("Magic 2011");
    expect(body.prints[2].setName).toBe("Double Masters 2022");
  });

  it("maps an initial Scryfall 404 to { prints: [] } (200)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 404 }), { status: 404 }),
    );

    const response = await GET(
      new NextRequest("http://local/api/cards/prints?name=Totally%20Unknown%20Card"),
      { params: Promise.resolve({ path: ["cards", "prints"] }) },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ prints: [] });
  });

  it("returns 503 CARD_LOOKUP_UNAVAILABLE on upstream failures", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("upstream error", { status: 500 }),
    );

    const response = await GET(
      new NextRequest("http://local/api/cards/prints?name=Lightning%20Bolt"),
      { params: Promise.resolve({ path: ["cards", "prints"] }) },
    );
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("CARD_LOOKUP_UNAVAILABLE");
  });
});
