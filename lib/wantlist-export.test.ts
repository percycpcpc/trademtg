import { describe, expect, it } from "vitest";
import type { Offer, Want } from "./client-types";
import {
  buildExportText,
  buildExportUrl,
  exportOfferers,
  ExportParamError,
  filterWantsForExport,
  formatWantExportLine,
  parseExportQuery,
  sortWantsForExport,
} from "./wantlist-export";

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_ID = "22222222-2222-4222-8222-222222222222";

const makeOffer = (
  id: string,
  memberId: string,
  name: string,
  status: Offer["status"] = "open",
): Offer => ({
  id,
  wantId: "want-1",
  offerer: { id: memberId, name, color: "#173BDB", revision: 1 },
  qty: 1,
  finish: "non-foil",
  status,
  editable: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

const makeWant = (overrides: Partial<Want> = {}): Want => ({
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

describe("filterWantsForExport", () => {
  const noOffers = makeWant({ id: "w1", cardName: "No Offers", offers: [] });
  const withdrawnOnly = makeWant({
    id: "w2",
    cardName: "Withdrawn Only",
    offers: [makeOffer("o1", ALICE_ID, "Alice", "withdrawn")],
  });
  const doneOnly = makeWant({
    id: "w3",
    cardName: "Done Only",
    offers: [makeOffer("o2", BOB_ID, "Bob", "done")],
  });
  const aliceOpen = makeWant({
    id: "w4",
    cardName: "Alice Open",
    offers: [makeOffer("o3", ALICE_ID, "Alice", "open")],
  });
  const bothOpen = makeWant({
    id: "w5",
    cardName: "Both Open",
    offers: [
      makeOffer("o4", ALICE_ID, "Alice", "open"),
      makeOffer("o5", BOB_ID, "Bob", "open"),
    ],
  });
  const wants = [noOffers, withdrawnOnly, doneOnly, aliceOpen, bothOpen];

  it("returns all wants for filter kind all", () => {
    const result = filterWantsForExport(wants, { kind: "all" });
    expect(result.map((w) => w.id)).toEqual(["w1", "w2", "w3", "w4", "w5"]);
    expect(result).not.toBe(wants);
  });

  it("treats withdrawn and done offers as unoffered and excludes open offers", () => {
    const result = filterWantsForExport(wants, { kind: "unoffered" });
    expect(result.map((w) => w.id)).toEqual(["w1", "w2", "w3"]);
  });

  it("returns only wants with an open offer from the chosen member", () => {
    expect(
      filterWantsForExport(wants, { kind: "offerer", memberId: ALICE_ID }).map(
        (w) => w.id,
      ),
    ).toEqual(["w4", "w5"]);
    expect(
      filterWantsForExport(wants, { kind: "offerer", memberId: BOB_ID }).map(
        (w) => w.id,
      ),
    ).toEqual(["w5"]);
  });

  it("summarizes open offerers sorted by name with distinct card counts", () => {
    expect(exportOfferers(wants)).toEqual([
      { id: ALICE_ID, name: "Alice", count: 2 },
      { id: BOB_ID, name: "Bob", count: 1 },
    ]);
  });
});

describe("sortWantsForExport", () => {
  it("preserves original order for default without mutating input", () => {
    const input = [
      makeWant({ id: "b", cardName: "Swords to Plowshares" }),
      makeWant({ id: "a", cardName: "Ancestral Recall" }),
    ];
    const result = sortWantsForExport(input, "default");
    expect(result.map((w) => w.id)).toEqual(["b", "a"]);
    expect(result).not.toBe(input);
  });

  it("sorts by name case-insensitively with set and numeric collector tiebreakers", () => {
    const input = [
      makeWant({ id: "1", cardName: "Lightning Bolt", setCode: "m11", collectorNo: "149" }),
      makeWant({ id: "2", cardName: "brainstorm", setCode: "ice", collectorNo: "61" }),
      makeWant({ id: "3", cardName: "Lightning Bolt", setCode: "lea", collectorNo: "10" }),
      makeWant({ id: "4", cardName: "Lightning Bolt", setCode: "lea", collectorNo: "2" }),
    ];
    const snapshotIds = input.map((w) => w.id);
    const result = sortWantsForExport(input, "name");
    expect(result.map((w) => w.id)).toEqual(["2", "4", "3", "1"]);
    expect(input.map((w) => w.id)).toEqual(snapshotIds);
  });

  it("sorts by set code then numeric collector number (#2 before #10)", () => {
    const input = [
      makeWant({ id: "1", cardName: "Card B", setCode: "mh2", collectorNo: "10" }),
      makeWant({ id: "2", cardName: "Card A", setCode: "mh2", collectorNo: "2" }),
      makeWant({ id: "3", cardName: "Card C", setCode: "cmm", collectorNo: "396" }),
      makeWant({ id: "4", cardName: "Card D", setCode: "mh2", collectorNo: "2a" }),
    ];
    const result = sortWantsForExport(input, "set");
    expect(result.map((w) => w.id)).toEqual(["3", "2", "4", "1"]);
  });

  it("sorts by typeGroup order (Land before Creature before Sorcery) then card name", () => {
    const input = [
      makeWant({ id: "sorc", cardName: "Ponder", typeLine: "Sorcery" }),
      makeWant({ id: "creat-z", cardName: "Ragavan", typeLine: "Legendary Creature — Monkey Pirate" }),
      makeWant({ id: "land", cardName: "Scalding Tarn", typeLine: "Land" }),
      makeWant({ id: "creat-a", cardName: "Birds of Paradise", typeLine: "Creature — Bird" }),
      makeWant({ id: "other", cardName: "Mystery", typeLine: null }),
    ];
    const result = sortWantsForExport(input, "type");
    expect(result.map((w) => w.id)).toEqual([
      "land",
      "creat-a",
      "creat-z",
      "sorc",
      "other",
    ]);
  });

  it("sorts by WUBRG -> Multi -> Colorless, then mythic before common, then name", () => {
    const input = [
      makeWant({ id: "colorless", cardName: "Sol Ring", colors: [], rarity: "uncommon" }),
      makeWant({ id: "multi", cardName: "Atraxa", colors: ["W", "U", "B", "G"], rarity: "mythic" }),
      makeWant({ id: "green", cardName: "Llanowar Elves", colors: ["G"], rarity: "common" }),
      makeWant({ id: "red", cardName: "Lightning Bolt", colors: ["R"], rarity: "common" }),
      makeWant({ id: "black", cardName: "Dark Ritual", colors: ["B"], rarity: "common" }),
      makeWant({ id: "blue-common", cardName: "Ponder", colors: ["U"], rarity: "common" }),
      makeWant({ id: "blue-mythic", cardName: "Force of Will", colors: ["U"], rarity: "mythic" }),
      makeWant({ id: "white", cardName: "Swords to Plowshares", colors: ["W"], rarity: "uncommon" }),
    ];
    const result = sortWantsForExport(input, "color");
    expect(result.map((w) => w.id)).toEqual([
      "white",
      "blue-mythic",
      "blue-common",
      "black",
      "red",
      "green",
      "multi",
      "colorless",
    ]);
  });
});

describe("formatWantExportLine & buildExportText", () => {
  it("omits set code for anyVersion and includes uppercase (SET) for exact printing", () => {
    expect(
      formatWantExportLine({
        qty: 4,
        cardName: "Lightning Bolt",
        setCode: "lea",
        anyVersion: false,
      }),
    ).toBe("4 Lightning Bolt (LEA)");
    expect(
      formatWantExportLine({
        qty: 1,
        cardName: "Counterspell",
        setCode: "mh2",
        anyVersion: true,
      }),
    ).toBe("1 Counterspell");
  });

  it("preserves legacy unresolved trailer for all and outputs clean lines when filtered", () => {
    const wants = [
      makeWant({ qty: 2, cardName: "Lightning Bolt", setCode: "lea", anyVersion: false }),
      makeWant({ qty: 1, cardName: "Counterspell", setCode: "mh2", anyVersion: true }),
    ];
    expect(buildExportText(wants, [], "all")).toBe(
      "2 Lightning Bolt (LEA)\n1 Counterspell\n# 0 unresolved line(s) excluded\n",
    );
    expect(
      buildExportText(wants, [{ rawText: "1   Mystery   Card" }], "all"),
    ).toBe(
      "2 Lightning Bolt (LEA)\n1 Counterspell\n# unresolved: 1 Mystery Card\n",
    );
    expect(
      buildExportText(wants, [{ rawText: "1 Mystery Card" }], "unoffered"),
    ).toBe("2 Lightning Bolt (LEA)\n1 Counterspell\n");
    expect(buildExportText([], [{ rawText: "1 Mystery Card" }], "offerer")).toBe(
      "",
    );
  });
});

describe("buildExportUrl & parseExportQuery", () => {
  it("builds minimal default URL and adds only non-default query params", () => {
    expect(buildExportUrl(ALICE_ID, { kind: "all" }, "default")).toBe(
      `/api/members/${ALICE_ID}/export`,
    );
    expect(buildExportUrl(ALICE_ID, { kind: "all" }, "name")).toBe(
      `/api/members/${ALICE_ID}/export?sort=name`,
    );
    expect(buildExportUrl(ALICE_ID, { kind: "unoffered" }, "default")).toBe(
      `/api/members/${ALICE_ID}/export?filter=unoffered`,
    );
    expect(
      buildExportUrl(ALICE_ID, { kind: "offerer", memberId: BOB_ID }, "set"),
    ).toBe(`/api/members/${ALICE_ID}/export?filter=offerer&offerer=${BOB_ID}&sort=set`);
  });

  it("parses defaults and validates invalid params", () => {
    expect(parseExportQuery(new URLSearchParams())).toEqual({
      filter: { kind: "all" },
      sort: "default",
    });
    expect(
      parseExportQuery(
        new URLSearchParams(`filter=offerer&offerer=${BOB_ID}&sort=color`),
      ),
    ).toEqual({
      filter: { kind: "offerer", memberId: BOB_ID },
      sort: "color",
    });
    expect(() =>
      parseExportQuery(new URLSearchParams("filter=bogus")),
    ).toThrow(ExportParamError);
    expect(() =>
      parseExportQuery(new URLSearchParams("sort=price")),
    ).toThrow(ExportParamError);
    expect(() =>
      parseExportQuery(new URLSearchParams("filter=offerer&offerer=not-a-uuid")),
    ).toThrow(ExportParamError);
  });
});
