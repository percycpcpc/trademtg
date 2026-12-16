import { describe, expect, it, vi } from "vitest";
import {
  commitResolvedImport,
  importTargets,
  parseImportMode,
  planImportChanges,
} from "./import-service";
import type { ResolvedLine } from "./import-service";

const card = (id: string, name: string) => ({
  scryfallId: id,
  cardName: name,
  imageUrl: null,
  setCode: "tst",
  collectorNo: "1",
  rarity: "rare",
  colors: [],
  typeLine: "Artifact",
});

const line = (
  lineNo: number,
  rawText: string,
  id: string | null,
  qty: number,
  op?: "add" | "remove",
): ResolvedLine => ({
  lineNo,
  rawText,
  state: "unresolved",
  parsedName: rawText.replace(/^[+-]?\d+\s+/, ""),
  qty,
  ...(op ? { op } : {}),
  ...(id ? { scryfallId: id, card: card(id, rawText.replace(/^[+-]?\d+\s+/, "")) } : { reason: "No exact Scryfall match" }),
});

describe("parseImportMode", () => {
  it("defaults to add and rejects unknown modes", () => {
    expect(parseImportMode(undefined)).toBe("add");
    expect(parseImportMode("replace")).toBe("replace");
    expect(parseImportMode("diff")).toBe("diff");
    expect(() => parseImportMode("wipe")).toThrowError(
      expect.objectContaining({ status: 422, code: "INVALID_IMPORT_MODE" }),
    );
  });
});

describe("planImportChanges", () => {
  const existing = [
    { scryfallId: "a", cardName: "Card A", qty: 2, offers: [] },
    { scryfallId: "b", cardName: "Card B", qty: 1, offers: [{ status: "open", qty: 1 }] },
    { scryfallId: "c", cardName: "Card C", qty: 4, offers: [{ status: "done", qty: 4 }] },
  ];

  it("add mode sums quantities", () => {
    const plan = planImportChanges("add", existing, [
      line(1, "3 Card A", "a", 3),
      line(2, "1 Card D", "d", 1),
    ]);
    expect(plan.added).toEqual([{ scryfallId: "d", cardName: "Card D", qty: 1 }]);
    expect(plan.changed).toEqual([{ scryfallId: "a", cardName: "Card A", from: 2, to: 5 }]);
    expect(plan.removed).toEqual([]);
    expect(plan.targets.get("a")?.qty).toBe(5);
    expect(plan.targets.get("d")?.qty).toBe(1);
  });

  it("replace mode removes omitted wants but keeps wants with open offers", () => {
    const plan = planImportChanges("replace", existing, [
      line(1, "3 Card A", "a", 3),
      line(2, "1 Card D", "d", 1),
    ]);
    expect(plan.added).toEqual([{ scryfallId: "d", cardName: "Card D", qty: 1 }]);
    expect(plan.changed).toEqual([{ scryfallId: "a", cardName: "Card A", from: 2, to: 3 }]);
    expect(plan.removed).toEqual([{ scryfallId: "c", cardName: "Card C", qty: 4 }]);
    expect(plan.keptWithOpenOffers).toEqual([
      { scryfallId: "b", cardName: "Card B", qty: 1, openOffers: 1 },
    ]);
    expect(plan.targets.has("b")).toBe(false);
  });

  it("diff mode applies +N and -N deltas and clamps at zero", () => {
    const plan = planImportChanges("diff", existing, [
      line(1, "+3 Card A", "a", 3, "add"),
      line(2, "-4 Card C", "c", 4, "remove"),
      line(3, "+1 Card D", "d", 1, "add"),
    ]);
    expect(plan.changed).toEqual([{ scryfallId: "a", cardName: "Card A", from: 2, to: 5 }]);
    expect(plan.removed).toEqual([{ scryfallId: "c", cardName: "Card C", qty: 4 }]);
    expect(plan.added).toEqual([{ scryfallId: "d", cardName: "Card D", qty: 1 }]);
    expect(plan.targets.has("b")).toBe(false);
  });

  it("rejects diff deltas that push a want above 9999", () => {
    expect(() =>
      planImportChanges("diff", [{ scryfallId: "a", cardName: "Card A", qty: 9998, offers: [] }], [
        line(1, "+2 Card A", "a", 2, "add"),
      ]),
    ).toThrowError(expect.objectContaining({ status: 422, code: "QTY_OUT_OF_RANGE" }));
  });

  it("collects unresolved lines with stable details", () => {
    const plan = planImportChanges("replace", existing, [
      line(1, "1 Mystery Card", null, 1),
    ]);
    expect(plan.unresolved).toEqual([
      {
        lineNo: 1,
        rawText: "1 Mystery Card",
        parsedName: "Mystery Card",
        reason: "No exact Scryfall match",
        code: "UNRESOLVED_LINE",
      },
    ]);
  });
});

describe("importTargets 9999 cap across all modes", () => {
  it("rejects resulting quantities above 9999 for add, replace, and diff", () => {
    expect(() =>
      importTargets({ a: 9995 }, [{ scryfallId: "a", qty: 5, state: "unresolved" }], "add"),
    ).toThrowError(expect.objectContaining({ status: 422, code: "QTY_OUT_OF_RANGE" }));

    expect(() =>
      importTargets(
        { a: 1 },
        [
          { scryfallId: "a", qty: 6000, state: "unresolved" },
          { scryfallId: "a", qty: 4000, state: "unresolved" },
        ],
        "replace",
      ),
    ).toThrowError(expect.objectContaining({ status: 422, code: "QTY_OUT_OF_RANGE" }));

    expect(() =>
      importTargets(
        { a: 9998 },
        [{ scryfallId: "a", qty: 2, op: "add", state: "unresolved" }],
        "diff",
      ),
    ).toThrowError(expect.objectContaining({ status: 422, code: "QTY_OUT_OF_RANGE" }));

    expect(
      importTargets({ a: 9995 }, [{ scryfallId: "a", qty: 4, state: "unresolved" }], "add"),
    ).toEqual([{ scryfallId: "a", currentQty: 9995, importQty: 4, targetQty: 9999 }]);
  });
});

describe("commitResolvedImport", () => {
  it("refuses to commit when lines are unresolved", async () => {
    const tx = {
      importBatch: { create: vi.fn() },
      want: { findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn(), deleteMany: vi.fn() },
    };
    await expect(
      commitResolvedImport(tx as any, "member-1", {
        requestId: "req-1",
        text: "1 Mystery Card",
        mode: "replace",
        ignoreBasics: false,
        lines: [line(1, "1 Mystery Card", null, 1)],
      }),
    ).rejects.toMatchObject({ status: 422, code: "UNRESOLVED_LINES" });
    expect(tx.importBatch.create).not.toHaveBeenCalled();
    expect(tx.want.deleteMany).not.toHaveBeenCalled();
  });

  it("stages resolved lines, deletes removed wants, and upserts targets atomically", async () => {
    const tx = {
      importBatch: { create: vi.fn().mockResolvedValue({ id: "batch-1" }) },
      want: {
        findMany: vi.fn().mockResolvedValue([
          { scryfallId: "c", cardName: "Card C", qty: 4, offers: [] },
          { scryfallId: "b", cardName: "Card B", qty: 1, offers: [{ status: "open", qty: 1 }] },
        ]),
        upsert: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      offer: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const result = await commitResolvedImport(tx as any, "member-1", {
      requestId: "req-1",
      text: "1 Card A",
      mode: "replace",
      ignoreBasics: false,
      lines: [line(1, "1 Card A", "a", 1)],
    });
    expect(tx.importBatch.create).toHaveBeenCalledOnce();
    expect(tx.want.deleteMany).toHaveBeenCalledWith({
      where: { memberId: "member-1", scryfallId: { in: ["c"] } },
    });
    expect(tx.want.upsert).toHaveBeenCalledOnce();
    expect(result).toEqual({
      batchId: "batch-1",
      keptWithOpenOffers: [{ scryfallId: "b", cardName: "Card B", qty: 1, openOffers: 1 }],
    });
  });
});
