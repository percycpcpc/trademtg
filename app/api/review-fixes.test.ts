import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "../../lib/server";
import { DELETE, PATCH, POST, PUT } from "./[...path]/route";
import { PUT as PUT_IMPORT_LINE } from "./import-lines/[id]/route";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OFFERER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const WANT_1 = "44444444-4444-4444-8444-444444444441";
const WANT_2 = "44444444-4444-4444-8444-444444444442";
const OFFER_1 = "55555555-5555-4555-8555-555555555551";
const LINE_1 = "66666666-6666-4666-8666-666666666661";
const BATCH_1 = "77777777-7777-4777-8777-777777777771";
const CARD_BOLT_1 = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
const CARD_BOLT_2 = "aaaaaaaa-aaaa-4aaa-8aaa-000000000002";
const CARD_LOTUS = "aaaaaaaa-aaaa-4aaa-8aaa-000000000003";
const CARD_RING = "aaaaaaaa-aaaa-4aaa-8aaa-000000000004";
const reqId = (n: number) =>
  `99999999-9999-4999-8999-${String(n).padStart(12, "0")}`;

const scryfallCard = (id: string, name: string, set = "m11", collector = "149") => ({
  id,
  name,
  set,
  collector_number: collector,
  rarity: "common",
  colors: ["R"],
  type_line: "Instant",
  image_uris: { normal: `https://img/${id}.jpg` },
});

const callRoute = (method: string, url: string, body?: unknown) => {
  const req = new NextRequest(`http://local${url}`, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const path = new URL(url, "http://local").pathname
    .replace(/^\/api\//, "")
    .split("/");
  return [req, { params: Promise.resolve({ path }) }] as const;
};

function makeFakeDb() {
  const members: any[] = [
    { id: OWNER, name: "Owner", nameKey: "owner", color: "#E60023", revision: 2, createdAt: new Date() },
    { id: OFFERER, name: "Offerer", nameKey: "offerer", color: "#173BDB", revision: 1, createdAt: new Date() },
  ];
  const wants: any[] = [
    {
      id: WANT_1,
      memberId: OWNER,
      scryfallId: CARD_BOLT_1,
      cardName: "Lightning Bolt",
      imageUrl: null,
      setCode: "m11",
      collectorNo: "149",
      rarity: "common",
      colors: ["R"],
      typeLine: "Instant",
      qty: 4,
      foilPref: "either",
      anyVersion: false,
      targetPriceHkd: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: WANT_2,
      memberId: OWNER,
      scryfallId: CARD_RING,
      cardName: "Sol Ring",
      imageUrl: null,
      setCode: "c21",
      collectorNo: "263",
      rarity: "uncommon",
      colors: [],
      typeLine: "Artifact",
      qty: 2,
      foilPref: "either",
      anyVersion: true,
      targetPriceHkd: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  const offers: any[] = [
    {
      id: OFFER_1,
      wantId: WANT_1,
      offererId: OFFERER,
      qty: 3,
      finish: "foil",
      status: "open",
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  const batches: any[] = [];
  const lines: any[] = [];
  const receipts: any[] = [];
  const lockedIds: string[] = [];

  const hydrateWant = (w: any) => ({
    ...w,
    offers: offers
      .filter((o) => o.wantId === w.id)
      .map((o) => ({ ...o, offerer: members.find((m) => m.id === o.offererId) })),
    printings: [],
  });

  const tx: any = {
    $queryRaw: vi.fn(async (_strings: any, id: string) => {
      lockedIds.push(id);
      return [];
    }),
    member: {
      findUnique: vi.fn(async ({ where, include, select }: any) => {
        const m = members.find((x) => x.id === where.id);
        if (!m) return null;
        if (select) {
          const out: any = {};
          for (const k of Object.keys(select)) out[k] = m[k];
          return out;
        }
        if (include) {
          return {
            ...m,
            wants: wants.filter((w) => w.memberId === m.id).map(hydrateWant),
            offers: offers
              .filter((o) => o.offererId === m.id)
              .map((o) => ({ ...o, want: wants.find((w) => w.id === o.wantId) })),
            imports: batches
              .filter((b) => b.memberId === m.id)
              .map((b) => ({ ...b, lines: lines.filter((l) => l.batchId === b.id) })),
          };
        }
        return { ...m };
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: any) => {
        const m = members.find((x) => x.id === where.id);
        if (!m) throw new Error("Not found");
        return { ...m };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const m = members.find((x) => x.id === where.id)!;
        if (data.revision?.increment) m.revision += data.revision.increment;
        return m;
      }),
      delete: vi.fn(async ({ where }: any) => {
        const idx = members.findIndex((x) => x.id === where.id);
        return members.splice(idx, 1)[0];
      }),
    },
    want: {
      findUnique: vi.fn(async ({ where, include }: any) => {
        const w = wants.find((x) => x.id === where.id);
        if (!w) return null;
        return include ? hydrateWant(w) : { ...w };
      }),
      findFirst: vi.fn(async ({ where }: any) => {
        return (
          wants.find(
            (w) =>
              w.memberId === where.memberId &&
              w.scryfallId === where.scryfallId &&
              (!where.id?.not || w.id !== where.id.not),
          ) ?? null
        );
      }),
      findMany: vi.fn(async ({ where }: any) =>
        wants
          .filter((w) => w.memberId === where.memberId)
          .map((w) => ({
            ...w,
            offers: offers.filter((o) => o.wantId === w.id),
          })),
      ),
      update: vi.fn(async ({ where, data }: any) => {
        const w = wants.find((x) => x.id === where.id)!;
        Object.assign(w, data);
        return w;
      }),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const key = where.memberId_scryfallId;
        const existing = wants.find(
          (w) => w.memberId === key.memberId && w.scryfallId === key.scryfallId,
        );
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
        const created = {
          id: `want-${wants.length + 1}`,
          foilPref: "either",
          targetPriceHkd: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...create,
        };
        wants.push(created);
        return created;
      }),
      delete: vi.fn(async ({ where }: any) => {
        const idx = wants.findIndex((w) => w.id === where.id);
        return wants.splice(idx, 1)[0];
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        let count = 0;
        for (let i = wants.length - 1; i >= 0; i--) {
          const w = wants[i];
          if (w.memberId === where.memberId && (!where.scryfallId || w.scryfallId === where.scryfallId)) {
            wants.splice(i, 1);
            count++;
          }
        }
        return { count };
      }),
    },
    offer: {
      findUnique: vi.fn(async ({ where, include }: any) => {
        const o = offers.find((x) => x.id === where.id);
        if (!o) return null;
        if (include?.want) {
          const w = wants.find((x) => x.id === o.wantId);
          return { ...o, want: w ? hydrateWant(w) : null };
        }
        return { ...o };
      }),
      findFirst: vi.fn(async ({ where }: any) =>
        offers.find(
          (o) =>
            o.wantId === where.wantId &&
            o.offererId === where.offererId &&
            (!where.status?.not || o.status !== where.status.not),
        ) ?? null,
      ),
      findMany: vi.fn(async ({ where }: any) =>
        offers.filter((o) => {
          const w = wants.find((x) => x.id === o.wantId);
          return (
            w &&
            w.memberId === where.want.memberId &&
            w.scryfallId === where.want.scryfallId &&
            o.status === where.status &&
            (where.qty?.gt === undefined || o.qty > where.qty.gt)
          );
        }),
      ),
      update: vi.fn(async ({ where, data }: any) => {
        const o = offers.find((x) => x.id === where.id)!;
        Object.assign(o, data, { updatedAt: new Date() });
        return { ...o };
      }),
      create: vi.fn(async ({ data }: any) => {
        const created = {
          id: `offer-${offers.length + 1}`,
          status: "open",
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        offers.push(created);
        return created;
      }),
      delete: vi.fn(async ({ where }: any) => {
        const idx = offers.findIndex((o) => o.id === where.id);
        return offers.splice(idx, 1)[0];
      }),
    },
    importBatch: {
      findUnique: vi.fn(async ({ where }: any) => {
        const b = batches.find(
          (x) =>
            x.memberId === where.memberId_requestId.memberId &&
            x.requestId === where.memberId_requestId.requestId,
        );
        return b ? { ...b, lines: lines.filter((l) => l.batchId === b.id) } : null;
      }),
      findFirst: vi.fn(async ({ where }: any) =>
        batches.find(
          (b) =>
            b.memberId === where.memberId &&
            (!where.contentHash || b.contentHash === where.contentHash),
        ) ?? null,
      ),
      create: vi.fn(async ({ data }: any) => {
        const batch = { id: `batch-${batches.length + 1}`, createdAt: new Date(), ...data };
        delete batch.lines;
        batches.push(batch);
        for (const l of data.lines?.create ?? []) {
          lines.push({ id: `line-${lines.length + 1}`, batchId: batch.id, state: "unresolved", ...l });
        }
        return { ...batch, lines: lines.filter((l) => l.batchId === batch.id) };
      }),
    },
    importLine: {
      findUnique: vi.fn(async ({ where, include }: any) => {
        const l = lines.find((x) => x.id === where.id);
        if (!l) return null;
        return include?.batch
          ? { ...l, batch: batches.find((b) => b.id === l.batchId) }
          : { ...l };
      }),
      findMany: vi.fn(async ({ where }: any) =>
        lines.filter((l) => {
          const b = batches.find((x) => x.id === l.batchId);
          return (
            (!where.batch?.memberId || b?.memberId === where.batch.memberId) &&
            (!where.state || l.state === where.state)
          );
        }),
      ),
      update: vi.fn(async ({ where, data }: any) => {
        const l = lines.find((x) => x.id === where.id)!;
        Object.assign(l, data);
        return l;
      }),
    },
    mutationReceipt: {
      findUnique: vi.fn(async ({ where }: any) =>
        receipts.find(
          (r) =>
            r.memberId === where.memberId_requestId.memberId &&
            r.requestId === where.memberId_requestId.requestId,
        ) ?? null,
      ),
      create: vi.fn(async ({ data }: any) => {
        receipts.push(data);
        return data;
      }),
    },
  };

  vi.spyOn(db, "$transaction").mockImplementation(async (fn: any) => fn(tx));
  for (const model of [
    "member",
    "want",
    "offer",
    "importBatch",
    "importLine",
    "mutationReceipt",
  ] as const) {
    vi.spyOn(db, model, "get").mockReturnValue(tx[model]);
  }

  return { members, wants, offers, batches, lines, receipts, lockedIds, tx };
}

describe("verified review finding regressions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("Finding 1: rejects reusing the same requestId across different body-light DELETE routes/targets", async () => {
    makeFakeDb();
    const shared = { actorMemberId: OWNER, requestId: reqId(1), expectedRevision: 2 };

    const first = await DELETE(...callRoute("DELETE", `/api/wants/${WANT_2}`, shared));
    expect(first.status).toBe(200);

    const second = await DELETE(
      ...callRoute("DELETE", `/api/offers/${OFFER_1}`, { ...shared, expectedRevision: 3 }),
    );
    expect(second.status).toBe(409);
    expect((await second.json()).code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("Finding 2: staged diff exceeding 9999 fails BEFORE creating batch/lines or bumping revision", async () => {
    const fake = makeFakeDb();
    fake.wants[1].qty = 9998;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ data: [scryfallCard(CARD_RING, "Sol Ring", "c21", "263")] }),
      })),
    );

    const res = await POST(
      ...callRoute("POST", `/api/members/${OWNER}/imports`, {
        actorMemberId: OWNER,
        requestId: reqId(2),
        text: "+2 Sol Ring",
        mode: "diff",
      }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("QTY_OUT_OF_RANGE");
    expect(fake.batches).toHaveLength(0);
    expect(fake.lines).toHaveLength(0);
    expect(fake.members[0].revision).toBe(2);
  });

  it("Finding 6: DELETE /members/:id validates UUID, locks in sorted order, and checks revision in-tx", async () => {
    const fake = makeFakeDb();
    const bad = await DELETE(
      ...callRoute("DELETE", "/api/members/not-a-uuid", {
        actorMemberId: OFFERER,
        requestId: reqId(3),
        expectedRevision: 1,
      }),
    );
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe("INVALID_ID");

    const stale = await DELETE(
      ...callRoute("DELETE", `/api/members/${OFFERER}`, {
        actorMemberId: OFFERER,
        requestId: reqId(4),
        expectedRevision: 0,
      }),
    );
    expect(stale.status).toBe(409);
    expect((await stale.json()).code).toBe("REVISION_CONFLICT");

    fake.lockedIds.length = 0;
    const ok = await DELETE(
      ...callRoute("DELETE", `/api/members/${OFFERER}`, {
        actorMemberId: OFFERER,
        requestId: reqId(5),
        expectedRevision: 1,
      }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      deletedId: OFFERER,
      affectedMemberIds: [OWNER],
    });
    expect(fake.lockedIds).toEqual([OWNER, OFFERER]);
    expect(fake.members[0].revision).toBe(3);
  });

  it("Finding 7: PUT /import-lines/:id validates JSON/UUIDs and blocks lowering qty below open offers", async () => {
    const fake = makeFakeDb();
    fake.batches.push({ id: BATCH_1, memberId: OWNER, requestId: reqId(6), contentHash: "h", mode: "add" });
    fake.lines.push({ id: LINE_1, batchId: BATCH_1, lineNo: 1, rawText: "1 Boltt", state: "unresolved" });

    const badJson = await PUT_IMPORT_LINE(
      new Request(`http://local/api/import-lines/${LINE_1}`, { method: "PUT", body: "{not-json" }),
      { params: Promise.resolve({ id: LINE_1 }) },
    );
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).code).toBe("INVALID_JSON");

    const badLineId = await PUT_IMPORT_LINE(
      new Request("http://local/api/import-lines/not-uuid", {
        method: "PUT",
        body: JSON.stringify({ actorMemberId: OWNER, requestId: reqId(7), expectedRevision: 2, scryfallId: CARD_BOLT_1, absoluteQty: 1 }),
      }),
      { params: Promise.resolve({ id: "not-uuid" }) },
    );
    expect(badLineId.status).toBe(400);
    expect((await badLineId.json()).code).toBe("INVALID_ID");

    const badCardId = await PUT_IMPORT_LINE(
      new Request(`http://local/api/import-lines/${LINE_1}`, {
        method: "PUT",
        body: JSON.stringify({ actorMemberId: OWNER, requestId: reqId(8), expectedRevision: 2, scryfallId: "bad", absoluteQty: 1 }),
      }),
      { params: Promise.resolve({ id: LINE_1 }) },
    );
    expect(badCardId.status).toBe(422);
    expect((await badCardId.json()).code).toBe("INVALID_ID");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => scryfallCard(CARD_BOLT_1, "Lightning Bolt"),
      })),
    );
    const conflict = await PUT_IMPORT_LINE(
      new Request(`http://local/api/import-lines/${LINE_1}`, {
        method: "PUT",
        body: JSON.stringify({
          actorMemberId: OWNER,
          requestId: reqId(9),
          expectedRevision: 2,
          scryfallId: CARD_BOLT_1,
          absoluteQty: 2,
        }),
      }),
      { params: Promise.resolve({ id: LINE_1 }) },
    );
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).code).toBe("OFFER_QTY_CONFLICT");
    expect(fake.wants[0].qty).toBe(4);
    expect(fake.lines[0].state).toBe("unresolved");
  });

  it("Finding 8: PUT /members/:id/wants rejects non-array items and batches via /cards/collection", async () => {
    makeFakeDb();
    const badMissing = await PUT(
      ...callRoute("PUT", `/api/members/${OWNER}/wants`, {
        actorMemberId: OWNER,
        requestId: reqId(10),
        expectedRevision: 2,
      }),
    );
    expect(badMissing.status).toBe(422);
    expect((await badMissing.json()).code).toBe("INVALID_ITEMS");

    const badObj = await PUT(
      ...callRoute("PUT", `/api/members/${OWNER}/wants`, {
        actorMemberId: OWNER,
        requestId: reqId(11),
        expectedRevision: 2,
        items: { not: "array" },
      }),
    );
    expect(badObj.status).toBe(422);
    expect((await badObj.json()).code).toBe("INVALID_ITEMS");

    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.identifiers).toEqual([
        { id: CARD_BOLT_1 },
        { id: CARD_BOLT_2 },
        { id: CARD_RING },
      ]);
      return {
        ok: true,
        json: async () => ({
          data: [
            scryfallCard(CARD_BOLT_1, "Lightning Bolt", "m11", "149"),
            scryfallCard(CARD_BOLT_2, "Lightning Bolt", "lea", "161"),
            scryfallCard(CARD_RING, "Sol Ring", "c21", "263"),
          ],
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const ok = await PUT(
      ...callRoute("PUT", `/api/members/${OWNER}/wants`, {
        actorMemberId: OWNER,
        requestId: reqId(12),
        expectedRevision: 2,
        items: [
          { scryfallId: CARD_BOLT_1, qty: 4 },
          { scryfallId: CARD_BOLT_2, qty: 1 },
          { scryfallId: CARD_RING, qty: 2 },
        ],
      }),
    );
    expect(ok.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.scryfall.com/cards/collection");
  });

  it("Finding 9: staged duplicate warning includes IMPORT_DUPLICATE, rejects commit->stage replay, and handles nonexistent member + P2002", async () => {
    const fake = makeFakeDb();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ data: [scryfallCard(CARD_RING, "Sol Ring", "c21", "263")] }),
      })),
    );

    const missingMember = await POST(
      ...callRoute("POST", `/api/members/${OTHER}/imports`, {
        actorMemberId: OTHER,
        requestId: reqId(13),
        text: "1 Sol Ring",
      }),
    );
    expect(missingMember.status).toBe(404);
    expect((await missingMember.json()).code).toBe("MEMBER_NOT_FOUND");

    const firstStage = await POST(
      ...callRoute("POST", `/api/members/${OWNER}/imports`, {
        actorMemberId: OWNER,
        requestId: reqId(14),
        text: "1 Sol Ring",
      }),
    );
    expect(firstStage.status).toBe(201);

    const duplicate = await POST(
      ...callRoute("POST", `/api/members/${OWNER}/imports`, {
        actorMemberId: OWNER,
        requestId: reqId(15),
        text: "1 Sol Ring",
      }),
    );
    expect(duplicate.status).toBe(409);
    const dupBody = await duplicate.json();
    expect(dupBody.code).toBe("IMPORT_DUPLICATE");
    expect(dupBody.duplicateWarning).toBe(true);
    expect(dupBody.error.code).toBe("IMPORT_DUPLICATE");

    // Completed commit:true requestId cannot be replayed as a non-commit staging call
    const commitReq = reqId(16);
    const committed = await POST(
      ...callRoute("POST", `/api/members/${OWNER}/imports`, {
        actorMemberId: OWNER,
        requestId: commitReq,
        expectedRevision: fake.members[0].revision,
        text: "1 Sol Ring",
        commit: true,
      }),
    );
    expect(committed.status).toBe(201);

    const commitToStage = await POST(
      ...callRoute("POST", `/api/members/${OWNER}/imports`, {
        actorMemberId: OWNER,
        requestId: commitReq,
        text: "1 Sol Ring",
      }),
    );
    expect(commitToStage.status).toBe(409);
    expect((await commitToStage.json()).code).toBe("IDEMPOTENCY_KEY_REUSED");

    // Concurrent P2002 replay returns 200 when matching staged batch exists
    const raceReq = reqId(17);
    const originalCreate = fake.tx.importBatch.create;
    fake.tx.importBatch.create = vi.fn(async (args: any) => {
      await originalCreate(args);
      const err: any = new Error("Unique constraint failed");
      err.code = "P2002";
      throw err;
    });
    const raceRes = await POST(
      ...callRoute("POST", `/api/members/${OWNER}/imports`, {
        actorMemberId: OWNER,
        requestId: raceReq,
        text: "1 Sol Ring",
        importAgain: true,
      }),
    );
    expect(raceRes.status).toBe(200);
    expect((await raceRes.json()).proposedItems).toHaveLength(1);
  });

  it("Finding 10: PUT /wants/:id/printing blocks open offers (409) and different card names (422)", async () => {
    const fake = makeFakeDb();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          url.includes(CARD_LOTUS)
            ? scryfallCard(CARD_LOTUS, "Black Lotus", "lea", "232")
            : scryfallCard(CARD_BOLT_2, "Lightning Bolt", "lea", "161"),
      })),
    );

    // WANT_1 has an open offer -> blocked with 409
    const blockedByOffer = await PUT(
      ...callRoute("PUT", `/api/wants/${WANT_1}/printing`, {
        actorMemberId: OWNER,
        requestId: reqId(18),
        expectedRevision: 2,
        scryfallId: CARD_BOLT_2,
      }),
    );
    expect(blockedByOffer.status).toBe(409);
    expect((await blockedByOffer.json()).code).toBe("OFFER_EXISTS");

    // Withdraw offer, then attempt to swap Lightning Bolt -> Black Lotus -> 422 INVALID_PRINTING
    fake.offers[0].status = "withdrawn";
    const wrongCard = await PUT(
      ...callRoute("PUT", `/api/wants/${WANT_1}/printing`, {
        actorMemberId: OWNER,
        requestId: reqId(19),
        expectedRevision: 2,
        scryfallId: CARD_LOTUS,
      }),
    );
    expect(wrongCard.status).toBe(422);
    expect((await wrongCard.json()).code).toBe("INVALID_PRINTING");

    // Same card name with no open offers -> succeeds
    const validSwap = await PUT(
      ...callRoute("PUT", `/api/wants/${WANT_1}/printing`, {
        actorMemberId: OWNER,
        requestId: reqId(20),
        expectedRevision: 2,
        scryfallId: CARD_BOLT_2,
      }),
    );
    expect(validSwap.status).toBe(200);
    expect(fake.wants[0].scryfallId).toBe(CARD_BOLT_2);
  });

  it("Finding 12 & 7: PATCH and PUT /offers/:id preserve foil finish on qty-only edits and check fresh tx state", async () => {
    const fake = makeFakeDb();
    const patched = await PATCH(
      ...callRoute("PATCH", `/api/offers/${OFFER_1}`, {
        actorMemberId: OFFERER,
        requestId: reqId(21),
        expectedRevision: 2,
        qty: 2,
      }),
    );
    expect(patched.status).toBe(200);
    const patchedBody = await patched.json();
    expect(patchedBody.offer.qty).toBe(2);
    expect(patchedBody.offer.finish).toBe("foil");

    const putted = await PUT(
      ...callRoute("PUT", `/api/offers/${OFFER_1}`, {
        actorMemberId: OFFERER,
        requestId: reqId(22),
        expectedRevision: 3,
        qty: 1,
      }),
    );
    expect(putted.status).toBe(200);
    const puttedBody = await putted.json();
    expect(puttedBody.offer.qty).toBe(1);
    expect(puttedBody.offer.finish).toBe("foil");

    // Simulate concurrent close between pre-tx read and inside-tx read
    const originalOfferFind = fake.tx.offer.findUnique;
    let calls = 0;
    fake.tx.offer.findUnique = vi.fn(async (args: any) => {
      calls++;
      const row = await originalOfferFind(args);
      return calls === 1 ? row : { ...row, status: "done" };
    });
    const staleEdit = await PATCH(
      ...callRoute("PATCH", `/api/offers/${OFFER_1}`, {
        actorMemberId: OFFERER,
        requestId: reqId(23),
        expectedRevision: 4,
        qty: 2,
      }),
    );
    expect(staleEdit.status).toBe(409);
    expect((await staleEdit.json()).code).toBe("OFFER_NOT_OPEN");
  });
});
