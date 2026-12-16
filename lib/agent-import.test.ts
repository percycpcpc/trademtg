import { afterEach, describe, expect, it, vi } from "vitest";
import { parseImport } from "./import-parser";
import { importNamesMatch, resolveImportLines } from "./import-service";

describe("tolerant decklist parsing", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("matches a double-faced card by its front face", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: [
            {
              id: "delver-id",
              name: "Delver of Secrets // Insectile Aberration",
              set: "isd",
              collector_number: "68",
            },
          ],
        }),
      })),
    );
    const [line] = await resolveImportLines(parseImport("1 Delver of Secrets (ISD) 68"));
    expect(line.scryfallId).toBe("delver-id");
    expect(line.card?.cardName).toBe("Delver of Secrets // Insectile Aberration");
  });

  it("matches a double-faced card by front face without a set code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: [
            {
              id: "delver-id",
              name: "Delver of Secrets // Insectile Aberration",
              set: "isd",
              collector_number: "68",
            },
          ],
        }),
      })),
    );
    const [line] = await resolveImportLines(parseImport("1 Delver of Secrets"));
    expect(line.scryfallId).toBe("delver-id");
  });

  it("resolves split-card full names like 'Wear // Tear' via Scryfall collection lookup", async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      const data: any[] = [];
      const notFound: any[] = [];
      for (const id of body.identifiers) {
        if (id.collector_number === "343" && id.set === "moc") {
          data.push({
            id: "wear-tear-id",
            name: "Wear // Tear",
            set: "moc",
            collector_number: "343",
          });
        // Scryfall /cards/collection rejects full 'A // B' names in `name`
        } else if (id.name?.includes(" // ")) {
          notFound.push(id);
        } else if (id.name === "Wear" && (!id.set || id.set === "moc")) {
          data.push({
            id: "wear-tear-id",
            name: "Wear // Tear",
            set: "moc",
            collector_number: "343",
          });
        } else {
          notFound.push(id);
        }
      }
      return { ok: true, json: async () => ({ data, not_found: notFound }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const [withSet, bare, frontOnly] = await resolveImportLines(
      parseImport("1 Wear // Tear (MOC) 343\n1 Wear // Tear\n1 Wear"),
    );
    expect(withSet.scryfallId).toBe("wear-tear-id");
    expect(bare.scryfallId).toBe("wear-tear-id");
    expect(frontOnly.scryfallId).toBe("wear-tear-id");
  });

  it("rejects mismatched split-card second faces and trailing // notes across all passes", async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      const data: any[] = [];
      for (const id of body.identifiers) {
        if (
          (id.collector_number === "343" && id.set === "moc") ||
          (id.name === "Wear" && (!id.set || id.set === "moc"))
        ) {
          data.push({
            id: "wear-tear-id",
            name: "Wear // Tear",
            set: "moc",
            collector_number: "343",
          });
        } else if (id.name === "Lightning Bolt") {
          data.push({
            id: "bolt-id",
            name: "Lightning Bolt",
            set: "m11",
            collector_number: "149",
          });
        }
      }
      return { ok: true, json: async () => ({ data }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const [wrongWithSet, wrongBare, boltNote, validFull, validFront] = await resolveImportLines(
      parseImport(
        [
          "1 Wear // Wrong (MOC) 343",
          "1 Wear // Wrong",
          "1 Lightning Bolt // inline note",
          "1 Wear // Tear",
          "1 Wear",
        ].join("\n"),
      ),
    );
    expect(wrongWithSet.scryfallId).toBeUndefined();
    expect(wrongBare.scryfallId).toBeUndefined();
    expect(boltNote.scryfallId).toBeUndefined();
    expect(validFull.scryfallId).toBe("wear-tear-id");
    expect(validFront.scryfallId).toBe("wear-tear-id");
  });

  it("matches split card full names and front faces", () => {
    expect(importNamesMatch("Wear // Tear", "Wear // Tear")).toBe(true);
    expect(importNamesMatch("Wear", "Wear // Tear")).toBe(true);
    expect(importNamesMatch("Delver of Secrets", "Delver of Secrets // Insectile Aberration")).toBe(true);
    expect(importNamesMatch("Delver", "Delver of Secrets // Insectile Aberration")).toBe(false);
  });

  it("ignores basic lands when ignoreBasics is set", () => {
    const lines = parseImport("1 Plains\n2x Snow-Covered Island\n1 Orcish Bowmasters", {
      ignoreBasics: true,
    });
    expect(lines[0]).toMatchObject({ state: "ignored", parsedName: "Plains" });
    expect(lines[1]).toMatchObject({ state: "ignored", parsedName: "Snow-Covered Island" });
    expect(lines[2]).toMatchObject({ state: "unresolved", parsedName: "Orcish Bowmasters" });
  });

  it("parses +N and -N diff lines and flags invalid diff quantities", () => {
    const lines = parseImport(
      "+2 Haunted Ridge\n-1 Wear // Tear\n3 Sol Ring\n+0 Forest\n1.5 Sol Ring\n0 Sol Ring\n.5 Sol Ring",
      { mode: "diff" },
    );
    expect(lines[0]).toMatchObject({ op: "add", qty: 2, parsedName: "Haunted Ridge", state: "unresolved" });
    expect(lines[1]).toMatchObject({ op: "remove", qty: 1, parsedName: "Wear // Tear", state: "unresolved" });
    expect(lines[2]).toMatchObject({ op: "add", qty: 3, parsedName: "Sol Ring", state: "unresolved" });
    expect(lines[3]).toMatchObject({ state: "unresolved", code: "INVALID_LINE" });
    expect(lines[4]).toMatchObject({ state: "unresolved", code: "INVALID_LINE" });
    expect(lines[5]).toMatchObject({ state: "unresolved", code: "INVALID_LINE" });
    expect(lines[6]).toMatchObject({ state: "unresolved", code: "INVALID_LINE" });
  });
});
