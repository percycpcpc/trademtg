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

describe("wantlist export visibility", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows Export .txt to a signed-out / non-owner viewer without owner edit controls", () => {
    const html = renderToStaticMarkup(<GalleryApp initial={list()} />);
    expect(html).toContain(`href="/api/members/${MEMBER_ID}/export"`);
    expect(html).toContain("Export .txt");
    expect(html).not.toContain("Import list");
    expect(html).not.toContain("Add one card");
  });

  it("routes non-owners through the unmatched-lines confirmation button when imports need repair", () => {
    const html = renderToStaticMarkup(
      <GalleryApp
        initial={list({
          unresolvedImports: [
            {
              id: "line-1",
              batchId: "batch-1",
              lineNo: 1,
              rawText: "1 Mystery Card",
              parsedName: "Mystery Card",
              qty: 1,
              reason: "not_found",
            },
          ],
        })}
      />,
    );
    expect(html).toContain("Export .txt");
    expect(html).not.toContain(`href="/api/members/${MEMBER_ID}/export"`);
    expect(html).not.toContain("Import list");
  });

  it("serves the export endpoint without an actor/owner parameter", async () => {
    vi.spyOn(db.member, "findUnique").mockResolvedValue({
      id: MEMBER_ID,
      name: "Percy",
      color: "blue",
      revision: 1,
      wants: [
        {
          id: "want-1",
          wantId: "want-1",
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
          offers: [],
          printings: [],
        },
        {
          id: "want-2",
          scryfallId: "scry-2",
          cardName: "Counterspell",
          imageUrl: null,
          setCode: "lea",
          collectorNo: "55",
          rarity: "uncommon",
          colors: ["U"],
          typeLine: "Instant",
          qty: 1,
          foilPref: "either",
          anyVersion: true,
          targetPriceHkd: null,
          offers: [],
          printings: [],
        },
      ],
      imports: [],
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
});
