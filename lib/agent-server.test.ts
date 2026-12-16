import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, db, fail, hash, idempotencyHash, idempotencyPayload, memberMutation } from "./server";

const MEMBER = "11111111-1111-4111-8111-111111111111";
const ACTOR = MEMBER;
const REQ = "22222222-2222-4222-8222-222222222222";

describe("agent error contract", () => {
  it("returns top-level {code, message} while keeping legacy error mirror", async () => {
    const res = fail(new ApiError(409, "REVISION_CONFLICT", "List changed", { revision: 4 }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("REVISION_CONFLICT");
    expect(body.message).toBe("List changed");
    expect(body.details).toEqual({ revision: 4 });
    expect(body.error).toMatchObject({ code: "REVISION_CONFLICT", message: "List changed" });
  });

  it("hashes JSON bodies independent of object key order", () => {
    expect(hash({ a: 1, b: { c: 2, d: [3, { e: 4, f: 5 }] } })).toBe(
      hash({ b: { d: [3, { f: 5, e: 4 }], c: 2 }, a: 1 }),
    );
    expect(hash({ a: 1 })).not.toBe(hash({ a: 2 }));
  });
});

describe("memberMutation compact + revision conflict", () => {
  afterEach(() => vi.restoreAllMocks());

  function mockTx(currentRevision = 2) {
    const tx = {
      $queryRaw: vi.fn(async () => []),
      member: {
        findUnique: vi.fn(async () => ({ id: MEMBER, revision: currentRevision })),
        update: vi.fn(async () => ({ id: MEMBER, revision: currentRevision + 1 })),
      },
      mutationReceipt: {
        findUnique: vi.fn(async () => null),
        create: vi.fn(async ({ data }: any) => data),
      },
      want: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ scryfallId: "card-a", cardName: "A", qty: 1 }])
          .mockResolvedValueOnce([
            { scryfallId: "card-b", cardName: "B", qty: 2 },
          ]),
      },
      importLine: {
        findMany: vi.fn(async () => [{ rawText: "1 Nope", reason: "No exact Scryfall match" }]),
      },
    };
    vi.spyOn(db, "$transaction").mockImplementation(async (fn: any) => fn(tx));
    return tx;
  }

  it("throws REVISION_CONFLICT with current revision on stale expectedRevision", async () => {
    mockTx(5);
    await expect(
      memberMutation(MEMBER, { actorMemberId: ACTOR, requestId: REQ, expectedRevision: 2 }, async () => ({})),
    ).rejects.toMatchObject({ status: 409, code: "REVISION_CONFLICT", details: { revision: 5 } });
  });

  it("returns compact diff summary without full snapshot when compact is set", async () => {
    const tx = mockTx(2);
    const result = await memberMutation(
      MEMBER,
      { actorMemberId: ACTOR, requestId: REQ, expectedRevision: 2 },
      async () => ({ ok: true }),
      { compact: true },
    );
    expect(result).toEqual({
      ok: true,
      revision: 3,
      added: [{ scryfallId: "card-b", cardName: "B", qty: 2 }],
      removed: [{ scryfallId: "card-a", cardName: "A", qty: 1 }],
      changed: [],
      unresolved: [{ line: "1 Nope", reason: "No exact Scryfall match" }],
    });
    expect(tx.importLine.findMany).toHaveBeenCalled();
  });

  it("ignores expectedRevision, requestId, and UI-only flags in idempotency payload", () => {
    const base = {
      actorMemberId: ACTOR,
      requestId: REQ,
      expectedRevision: 4,
      text: "1 Sol Ring",
      mode: "replace",
      items: [{ qty: 1, scryfallId: "card-a" }],
    };
    const retried = {
      ...base,
      requestId: "33333333-3333-4333-8333-333333333333",
      expectedRevision: 9,
      compact: true,
      importAgain: true,
    };
    expect(hash(idempotencyPayload(base))).toBe(hash(idempotencyPayload(retried)));
    expect(hash(idempotencyPayload(base))).not.toBe(
      hash(idempotencyPayload({ ...base, text: "2 Sol Ring" })),
    );
    expect(hash(idempotencyPayload(base))).not.toBe(
      hash(idempotencyPayload({ ...base, items: [{ scryfallId: "card-a", qty: 2 }] })),
    );
  });

  it("replays a stored receipt when only expectedRevision or key order changed", async () => {
    const tx = mockTx(6);
    const original = { actorMemberId: ACTOR, requestId: REQ, expectedRevision: 4, text: "1 Sol Ring" };
    const stored = { revision: 5, added: [], removed: [], changed: [], unresolved: [] };
    tx.mutationReceipt.findUnique.mockResolvedValueOnce({
      payloadHash: idempotencyHash(original),
      response: stored,
    } as any);
    const result = await memberMutation(
      MEMBER,
      { text: "1 Sol Ring", expectedRevision: 6, compact: true, actorMemberId: ACTOR, requestId: REQ },
      async () => {
        throw new Error("must not re-apply");
      },
      { compact: true },
    );
    expect(result).toEqual(stored);
  });

  it("rejects reusing a requestId with the same actor/body across different scopes", async () => {
    const tx = mockTx(6);
    const body = { actorMemberId: ACTOR, requestId: REQ, expectedRevision: 6 };
    const stored = { deletedId: "want-1", revision: 7 };
    tx.mutationReceipt.findUnique.mockResolvedValueOnce({
      payloadHash: idempotencyHash(body, "DELETE /api/wants/:id:want-1"),
      response: stored,
    } as any);
    await expect(
      memberMutation(
        MEMBER,
        body,
        async () => ({ deletedId: "offer-1" }),
        { scope: "DELETE /api/offers/:id:offer-1" },
      ),
    ).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });

    tx.mutationReceipt.findUnique.mockResolvedValueOnce({
      payloadHash: idempotencyHash(body, "DELETE /api/wants/:id:want-1"),
      response: stored,
    } as any);
    await expect(
      memberMutation(
        MEMBER,
        body,
        async () => ({ deletedId: "want-2" }),
        { scope: "DELETE /api/wants/:id:want-2" },
      ),
    ).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
  });
});
