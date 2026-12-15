import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "./server";
import { GET, POST } from "../app/api/[...path]/route";

const MEMBER_ID = "11111111-1111-4111-8111-111111111111";
const OFFERER_ID = "22222222-2222-4222-8222-222222222222";
const reqId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cardId = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;

const CATALOG = [
  { id: cardId(1), name: "Orcish Bowmasters", set: "ltr", collector_number: "103", rarity: "rare", colors: ["B"], type_line: "Creature — Orc Archer" },
  { id: cardId(2), name: "Haunted Ridge", set: "mid", collector_number: "263", rarity: "rare", colors: ["B", "G"], type_line: "Land" },
  { id: cardId(3), name: "Court of Embereth", set: "eld", collector_number: "120", rarity: "rare", colors: ["R"], type_line: "Enchantment" },
  { id: cardId(4), name: "Delver of Secrets // Insectile Aberration", set: "isd", collector_number: "68", rarity: "common", colors: ["U"], type_line: "Creature — Human Wizard" },
  { id: cardId(5), name: "Sol Ring", set: "c21", collector_number: "263", rarity: "uncommon", colors: [], type_line: "Artifact" },
  { id: cardId(6), name: "Wear // Tear", set: "dgm", collector_number: "135", rarity: "uncommon", colors: ["R", "W"], type_line: "Instant" },
  { id: cardId(7), name: "Old Omitted Card", set: "lea", collector_number: "1", rarity: "rare", colors: [], type_line: "Artifact" },
  { id: cardId(8), name: "Offered Want", set: "lea", collector_number: "2", rarity: "rare", colors: [], type_line: "Artifact" },
];

function makeFakeDb() {
  const members = [
    { id: MEMBER_ID, name: "Arvin", nameKey: "arvin", color: "#E60023", revision: 3, createdAt: new Date() },
    { id: OFFERER_ID, name: "Percy", nameKey: "percy", color: "#173BDB", revision: 1, createdAt: new Date() },
  ];
  const wants: any[] = [
    { id: "want-old", memberId: MEMBER_ID, scryfallId: cardId(7), cardName: "Old Omitted Card", imageUrl: null, setCode: "lea", collectorNo: "1", rarity: "rare", colors: [], typeLine: "Artifact", qty: 2, foilPref: "either", anyVersion: true, targetPriceHkd: null, createdAt: new Date(), updatedAt: new Date() },
    { id: "want-offered", memberId: MEMBER_ID, scryfallId: cardId(8), cardName: "Offered Want", imageUrl: null, setCode: "lea", collectorNo: "2", rarity: "rare", colors: [], typeLine: "Artifact", qty: 1, foilPref: "either", anyVersion: true, targetPriceHkd: null, createdAt: new Date(), updatedAt: new Date() },
  ];
  const offers: any[] = [
    { id: "offer-1", wantId: "want-offered", offererId: OFFERER_ID, qty: 1, finish: "non-foil", status: "open", createdAt: new Date(), updatedAt: new Date() },
  ];
  const batches: any[] = [];
  const lines: any[] = [];
  const receipts: any[] = [];

  const matchInclude = (w: any) => ({
    ...w,
    offers: offers
      .filter((o) => o.wantId === w.id)
      .map((o) => ({ ...o, offerer: members.find((m) => m.id === o.offererId) })),
    printings: [],
  });

  const tx: any = {
    $queryRaw: vi.fn(async () => []),
    member: {
      findUnique: vi.fn(async ({ where, select, include }: any) => {
        const m = members.find((x) => x.id === where.id);
        if (!m) return null;
        if (select) {
          const out: any = {};
          for (const k of Object.keys(select)) {
            if (k === "wants") {
              out.wants = wants
                .filter((w) => w.memberId === m.id)
                .map((w) => ({ cardName: w.cardName, qty: w.qty, scryfallId: w.scryfallId }))
                .sort((a, b) => a.cardName.localeCompare(b.cardName));
            } else out[k] = (m as any)[k];
          }
          return out;
        }
        if (include)
          return {
            ...m,
            wants: wants.filter((w) => w.memberId === m.id).map(matchInclude),
            imports: batches
              .filter((b) => b.memberId === m.id)
              .map((b) => ({ ...b, lines: lines.filter((l) => l.batchId === b.id) })),
          };
        return { ...m };
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: any) => {
        const m = members.find((x) => x.id === where.id);
        if (!m) throw new Error("Not found");
        return { ...m };
      }),
      findMany: vi.fn(async () => members.map((m) => ({ id: m.id, name: m.name, color: m.color, revision: m.revision }))),
      update: vi.fn(async ({ where, data }: any) => {
        const m = members.find((x) => x.id === where.id)!;
        if (data.revision?.increment) m.revision += data.revision.increment;
        return m;
      }),
    },
    mutationReceipt: {
      findUnique: vi.fn(async ({ where }: any) =>
        receipts.find((r) => r.memberId === where.memberId_requestId.memberId && r.requestId === where.memberId_requestId.requestId) ?? null,
      ),
      create: vi.fn(async ({ data }: any) => {
        receipts.push(data);
        return data;
      }),
    },
    want: {
      findMany: vi.fn(async ({ where, select, include }: any) => {
        let rows = wants.filter((w) => w.memberId === where.memberId);
        if (where.scryfallId?.in) rows = rows.filter((w) => where.scryfallId.in.includes(w.scryfallId));
        if (select?.cardName && select?.qty && select?.scryfallId && !select?.offers && !select?.id)
          return rows.map((w) => ({ scryfallId: w.scryfallId, cardName: w.cardName, qty: w.qty }));
        return rows.map((w) => ({
          ...w,
          offers: include?.offers
            ? offers.filter((o) => o.wantId === w.id && (!include.offers.where?.status || o.status === include.offers.where.status))
            : offers.filter((o) => o.wantId === w.id),
        }));
      }),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const key = where.memberId_scryfallId;
        const existing = wants.find((w) => w.memberId === key.memberId && w.scryfallId === key.scryfallId);
        if (existing) {
          Object.assign(existing, update, { updatedAt: new Date() });
          return existing;
        }
        const created = { id: `want-${wants.length + 1}`, foilPref: "either", targetPriceHkd: null, createdAt: new Date(), updatedAt: new Date(), ...create };
        wants.push(created);
        return created;
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        let count = 0;
        for (let i = wants.length - 1; i >= 0; i--) {
          const w = wants[i];
          if (w.memberId === where.memberId && (!where.scryfallId?.in || where.scryfallId.in.includes(w.scryfallId))) {
            wants.splice(i, 1);
            count++;
          }
        }
        return { count };
      }),
    },
    offer: {
      findMany: vi.fn(async ({ where }: any) =>
        offers.filter((o) => {
          const w = wants.find((x) => x.id === o.wantId);
          return w && w.memberId === where.want.memberId && w.scryfallId === where.want.scryfallId && o.status === where.status && (!where.qty?.gt || o.qty > where.qty.gt);
        }),
      ),
    },
    importBatch: {
      findUnique: vi.fn(async ({ where }: any) => {
        const b = batches.find((x) => x.memberId === where.memberId_requestId.memberId && x.requestId === where.memberId_requestId.requestId);
        return b ? { ...b, lines: lines.filter((l) => l.batchId === b.id) } : null;
      }),
      findFirst: vi.fn(async ({ where }: any) =>
        batches.find((b) => b.memberId === where.memberId && (!where.id || b.id === where.id) && (!where.contentHash || b.contentHash === where.contentHash)) ?? null,
      ),
      create: vi.fn(async ({ data }: any) => {
        const batch = { id: `batch-${batches.length + 1}`, createdAt: new Date(), ...data };
        delete (batch as any).lines;
        batches.push(batch);
        for (const l of data.lines?.create ?? []) {
          lines.push({ id: `line-${lines.length + 1}`, batchId: batch.id, state: "unresolved", ...l });
        }
        return { ...batch, lines: lines.filter((l) => l.batchId === batch.id) };
      }),
    },
    importLine: {
      findMany: vi.fn(async ({ where }: any) =>
        lines.filter((l) => {
          const b = batches.find((x) => x.id === l.batchId);
          return (!where.batch?.memberId || b?.memberId === where.batch.memberId) && (!where.state || l.state === where.state);
        }),
      ),
    },
  };

  return {
    members,
    wants,
    offers,
    lines,
    batches,
    tx,
    $transaction: vi.fn(async (fn: any) => fn(tx)),
  };
}

const scryfallStub = vi.fn(async (_url: any, init?: any) => {
  const body = JSON.parse(init?.body ?? "{}");
  const ids = body.identifiers ?? [];
  const data = CATALOG.filter((c) =>
    ids.some((id: any) => {
      if (id.id) return c.id === id.id;
      if (id.collector_number) return c.set === id.set && c.collector_number === id.collector_number;
      if (id.name) {
        const q = id.name.toLowerCase();
        const match = c.name.toLowerCase() === q || c.name.toLowerCase().startsWith(`${q} // `);
        return match && (!id.set || c.set === id.set);
      }
      return false;
    }),
  );
  return { ok: true, json: async () => ({ data }) };
});

const call = (method: string, url: string, body?: unknown) => {
  const req = new NextRequest(`http://local${url}`, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const path = new URL(url, "http://local").pathname.replace(/^\/api\//, "").split("/");
  return { req, ctx: { params: Promise.resolve({ path }) } };
};

async function readJsonUnder5Kb(res: Response) {
  const text = await res.text();
  expect(Buffer.byteLength(text, "utf8")).toBeLessThan(5120);
  return JSON.parse(text);
}

describe("agent 4-request acceptance flow", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", scryfallStub);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("finds member, dry-runs a 15-line Moxfield list, commits replace once, retries safely, and exports unresolved comments", async () => {
    const fake = makeFakeDb();
    vi.spyOn(db, "$transaction").mockImplementation(fake.$transaction);
    for (const model of ["member", "want", "offer", "importBatch", "importLine", "mutationReceipt"] as const)
      vi.spyOn(db, model, "get").mockReturnValue(fake.tx[model]);

    // Request 1: find member id by name
    const r1 = await GET(...Object.values(call("GET", "/api/members")) as [NextRequest, any]);
    expect(r1.status).toBe(200);
    const membersBody = await readJsonUnder5Kb(r1);
    const arvin = membersBody.members.find((m: any) => m.name === "Arvin");
    expect(arvin.id).toBe(MEMBER_ID);

    const deck15 = [
      "Deck",
      "1 Orcish Bowmasters",
      "1 Haunted Ridge (MID) 263",
      "1 Court of Embereth",
      "1 Delver of Secrets",
      "1 Wear // Tear",
      "4x Sol Ring *F*",
      "+2 Haunted Ridge",
      "2 Plains",
      "1 Snow-Covered Island",
      "# comment",
      "// another comment",
      "",
      "1 Mystery Unmatched Card",
      "1 [No Name]",
    ].join("\n");

    // Request 2: dry-run (no writes, no revision bump)
    const dry = await POST(
      ...Object.values(
        call("POST", `/api/members/${MEMBER_ID}/imports?dryRun=1&ignoreBasics=1`, {
          actorMemberId: MEMBER_ID,
          requestId: reqId(1),
          text: deck15,
          mode: "add",
        }),
      ) as [NextRequest, any],
    );
    expect(dry.status).toBe(200);
    const dryBody = await readJsonUnder5Kb(dry);
    expect(dryBody.dryRun).toBe(true);
    expect(dryBody.revision).toBe(3);
    expect(dryBody.matched.length).toBeGreaterThanOrEqual(6);
    expect(dryBody.unmatched.length).toBe(3);
    expect(dryBody.unmatched.map((u: any) => u.rawText)).toEqual([
      "+2 Haunted Ridge",
      "1 Mystery Unmatched Card",
      "1 [No Name]",
    ]);
    expect(fake.members[0].revision).toBe(3);
    expect(fake.batches.length).toBe(0);

    // Stage a list with an unresolved line so /export includes "# unresolved:" comments
    const stage = await POST(
      ...Object.values(
        call("POST", `/api/members/${MEMBER_ID}/imports`, {
          actorMemberId: MEMBER_ID,
          requestId: reqId(2),
          text: "1 Mystery Unmatched Card",
        }),
      ) as [NextRequest, any],
    );
    expect(stage.status).toBe(201);
    const stageBody = await readJsonUnder5Kb(stage);
    const stagedRevision = stageBody.baseRevision;

    // Request 3: one-call committed replace
    const commitPayload = {
      actorMemberId: MEMBER_ID,
      requestId: reqId(3),
      expectedRevision: stagedRevision,
      text: "1 Orcish Bowmasters\n1 Haunted Ridge\n1 Delver of Secrets\n4 Sol Ring\n2 Plains",
      mode: "replace",
      ignoreBasics: true,
      commit: true,
    };
    const commit = await POST(
      ...Object.values(call("POST", `/api/members/${MEMBER_ID}/imports`, commitPayload)) as [NextRequest, any],
    );
    expect(commit.status).toBe(201);
    const commitBody = await readJsonUnder5Kb(commit);
    expect(commitBody.revision).toBe(stagedRevision + 1);
    expect(commitBody.added.map((x: any) => x.cardName).sort()).toEqual([
      "Delver of Secrets // Insectile Aberration",
      "Haunted Ridge",
      "Orcish Bowmasters",
      "Sol Ring",
    ]);
    expect(commitBody.removed).toEqual([{ scryfallId: cardId(7), cardName: "Old Omitted Card", qty: 2 }]);
    expect(commitBody.keptWithOpenOffers).toEqual([{ scryfallId: cardId(8), cardName: "Offered Want", qty: 1, openOffers: 1 }]);
    expect(commitBody.unresolved).toEqual([{ line: "1 Mystery Unmatched Card", reason: "No exact Scryfall match" }]);

    // Retry the exact same commit (even with a newer expectedRevision): no double-apply, same result
    const retry = await POST(
      ...Object.values(
        call("POST", `/api/members/${MEMBER_ID}/imports`, { ...commitPayload, expectedRevision: commitBody.revision }),
      ) as [NextRequest, any],
    );
    expect(retry.status).toBe(200);
    expect(await readJsonUnder5Kb(retry)).toEqual(commitBody);
    expect(fake.members[0].revision).toBe(commitBody.revision);

    // Request 4: read back as plain text with unresolved comments
    const exp = await GET(
      ...Object.values(call("GET", `/api/members/${MEMBER_ID}/export`)) as [NextRequest, any],
    );
    expect(exp.status).toBe(200);
    const exported = await exp.text();
    expect(Buffer.byteLength(exported, "utf8")).toBeLessThan(5120);
    expect(exported).toContain("1 Orcish Bowmasters");
    expect(exported).toContain("4 Sol Ring");
    expect(exported).toContain("1 Delver of Secrets // Insectile Aberration");
    expect(exported).toContain("1 Offered Want");
    expect(exported).not.toContain("Old Omitted Card");
    expect(exported).toContain("# unresolved: 1 Mystery Unmatched Card");
    expect(exported).not.toContain("Plains");

    // Compact read stays tiny and shaped as {name, qty, scryfallId}
    const compact = await GET(
      ...Object.values(call("GET", `/api/members/${MEMBER_ID}?compact=1`)) as [NextRequest, any],
    );
    const compactBody = await readJsonUnder5Kb(compact);
    expect(compactBody.member).toEqual({ id: MEMBER_ID, name: "Arvin", revision: commitBody.revision });
    expect(compactBody.wants[0]).toEqual({ name: "Delver of Secrets // Insectile Aberration", qty: 1, scryfallId: cardId(4) });
  });

  it("rejects commit:true reusing a requestId that was only staged", async () => {
    const fake = makeFakeDb();
    vi.spyOn(db, "$transaction").mockImplementation(fake.$transaction);
    for (const model of ["member", "want", "offer", "importBatch", "importLine", "mutationReceipt"] as const)
      vi.spyOn(db, model, "get").mockReturnValue(fake.tx[model]);

    const sharedId = reqId(10);
    const stage = await POST(
      ...Object.values(
        call("POST", `/api/members/${MEMBER_ID}/imports`, {
          actorMemberId: MEMBER_ID,
          requestId: sharedId,
          text: "1 Sol Ring",
        }),
      ) as [NextRequest, any],
    );
    expect(stage.status).toBe(201);
    const revAfterStage = fake.members[0].revision;

    const res = await POST(
      ...Object.values(
        call("POST", `/api/members/${MEMBER_ID}/imports`, {
          actorMemberId: MEMBER_ID,
          requestId: sharedId,
          expectedRevision: revAfterStage,
          text: "1 Sol Ring",
          commit: true,
        }),
      ) as [NextRequest, any],
    );
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(fake.members[0].revision).toBe(revAfterStage);
    expect(fake.wants.some((w) => w.scryfallId === cardId(5))).toBe(false);
  });

  it("blocks staged diff commits that reduce an offered want to zero", async () => {
    const fake = makeFakeDb();
    vi.spyOn(db, "$transaction").mockImplementation(fake.$transaction);
    for (const model of ["member", "want", "offer", "importBatch", "importLine", "mutationReceipt"] as const)
      vi.spyOn(db, model, "get").mockReturnValue(fake.tx[model]);

    const diffBatchId = "bbbbbbbb-bbbb-4bbb-8bbb-000000000001";
    const diffLineId = "cccccccc-cccc-4ccc-8ccc-000000000001";
    fake.lines.push({
      id: diffLineId,
      batchId: diffBatchId,
      lineNo: 1,
      rawText: "-1 Offered Want",
      parsedName: "Offered Want",
      qty: 1,
      op: "remove",
      state: "unresolved",
      resolvedScryfallId: cardId(8),
    });
    fake.batches.push({
      id: diffBatchId,
      memberId: MEMBER_ID,
      requestId: reqId(11),
      contentHash: "x",
      mode: "diff",
      createdAt: new Date(),
    });

    const { PUT } = await import("../app/api/[...path]/route");
    const res = await PUT(
      ...Object.values(
        call("PUT", `/api/members/${MEMBER_ID}/wants`, {
          actorMemberId: MEMBER_ID,
          requestId: reqId(12),
          expectedRevision: fake.members[0].revision,
          importBatchId: diffBatchId,
          resolveLineIds: [diffLineId],
          items: [{ scryfallId: cardId(8), qty: 0 }],
        }),
      ) as [NextRequest, any],
    );
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("OFFER_QTY_CONFLICT");
    expect(fake.wants.some((w) => w.scryfallId === cardId(8))).toBe(true);
    expect(fake.offers.some((o) => o.id === "offer-1")).toBe(true);
  });
});
