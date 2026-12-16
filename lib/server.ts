import { Prisma, PrismaClient } from "@prisma/client";
import { createHash } from "crypto";
const g = globalThis as unknown as { prisma?: PrismaClient };
export const db = g.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== "production") g.prisma = db;
export const palette = [
  "#E60023",
  "#650F26",
  "#173BDB",
  "#006B60",
  "#7435B8",
  "#B94300",
  "#237A24",
  "#B51C80",
  "#794426",
  "#315A73",
];
const canonicalJson = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonicalJson((value as Record<string, unknown>)[k])]),
    );
  return value;
};
export const hash = (x: unknown) =>
  createHash("sha256")
    .update(typeof x === "string" ? x : JSON.stringify(canonicalJson(x)))
    .digest("hex");
export function idempotencyPayload(b: Record<string, unknown> | null | undefined) {
  const {
    expectedRevision: _expectedRevision,
    requestId: _requestId,
    importAgain: _importAgain,
    compact: _compact,
    dryRun: _dryRun,
    ...rest
  } = b ?? {};
  return rest;
}
export function idempotencyHash(
  b: Record<string, unknown> | null | undefined,
  scope?: string,
) {
  return hash({ scope: scope ?? null, payload: idempotencyPayload(b) });
}
export const money = (x: Prisma.Decimal | string) =>
  new Prisma.Decimal(x).toFixed(2);
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
export const fail = (e: unknown) => {
  const x =
    e instanceof ApiError
      ? e
      : new ApiError(500, "INTERNAL_ERROR", "Unexpected server error");
  return Response.json(
    {
      code: x.code,
      message: x.message,
      ...(x.details === undefined ? {} : { details: x.details }),
      // Legacy mirror kept for older browser clients; agents read top-level code/message.
      error: { code: x.code, message: x.message, details: x.details },
    },
    { status: x.status },
  );
};
export const validUuid = (x: unknown): x is string =>
  typeof x === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    x,
  );
export function normalizeName(value: unknown) {
  if (typeof value !== "string")
    throw new ApiError(422, "INVALID_NAME", "Enter a member name");
  const name = value.normalize("NFC").trim().replace(/\s+/g, " ");
  if (
    name.length < 1 ||
    name.length > 40 ||
    /[\/\\\x00-\x1f]/.test(name) ||
    /^(api|_next|favicon\.ico|robots\.txt|sitemap\.xml)$/i.test(name)
  )
    throw new ApiError(
      422,
      "INVALID_NAME",
      "Name must be 1–40 characters and URL-safe",
    );
  return { name, nameKey: name.toLocaleLowerCase("en-US") };
}
export function common(b: any) {
  if (
    !validUuid(b?.actorMemberId) ||
    !validUuid(b?.requestId) ||
    !Number.isInteger(b?.expectedRevision)
  )
    throw new ApiError(
      400,
      "INVALID_REQUEST",
      "actorMemberId, requestId and expectedRevision are required",
    );
  return b as {
    actorMemberId: string;
    requestId: string;
    expectedRevision: number;
  };
}
export function parseQty(x: unknown, zero = false) {
  if (!Number.isInteger(x) || Number(x) < (zero ? 0 : 1) || Number(x) > 9999)
    throw new ApiError(
      422,
      "INVALID_QUANTITY",
      "Quantity must be an integer between 1 and 9999",
    );
  return Number(x);
}
export function parseMoney(x: unknown) {
  if (typeof x !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(x))
    throw new ApiError(
      422,
      "INVALID_PRICE",
      "Use a nonnegative decimal string with at most two decimals",
    );
  return new Prisma.Decimal(x);
}
export function parseFoilPref(x: unknown) {
  if (x !== "foil" && x !== "non-foil" && x !== "either")
    throw new ApiError(422, "INVALID_FOIL_PREFERENCE", "Foil preference must be foil, non-foil, or either");
  return x;
}
export function parseFinish(x: unknown) {
  if (x !== "foil" && x !== "non-foil")
    throw new ApiError(422, "INVALID_FINISH", "Finish must be foil or non-foil");
  return x;
}
export function parseTargetPrice(x: unknown) {
  if (x === null) return null;
  if (typeof x !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(x) || x.split(".")[0].length > 8)
    throw new ApiError(422, "INVALID_TARGET_PRICE", "Target price must be null or a decimal string from 0 to 99999999.99");
  return new Prisma.Decimal(x);
}
export function parseBorrowBody(b: any) {
  const parties = validateBorrowParties(b?.borrowerId, b?.lenderId);
  if (!validUuid(b?.scryfallId))
    throw new ApiError(
      422,
      "INVALID_BORROW",
      "Borrower, lender, and card are required",
    );
  return {
    ...parties,
    scryfallId: b.scryfallId as string,
    qty: parseQty(b.qty),
  };
}
export function validateBorrowParties(borrowerId: unknown, lenderId: unknown) {
  if (!validUuid(borrowerId) || !validUuid(lenderId))
    throw new ApiError(422, "INVALID_BORROW", "Borrower and lender are required");
  if (borrowerId === lenderId)
    throw new ApiError(
      400,
      "BORROW_PARTIES_MUST_DIFFER",
      "Borrower and lender must be different members",
    );
  return { borrowerId, lenderId };
}
export function parseBorrowStatus(x: unknown) {
  if (x !== "outstanding" && x !== "returned")
    throw new ApiError(
      422,
      "INVALID_BORROW_STATUS",
      "Borrow status must be outstanding or returned",
    );
  return x;
}
const include = {
  wants: { include: {
    offers: { include: { offerer: true } },
    printings: { orderBy: { createdAt: "asc" as const } },
  } },
  imports: { include: { lines: true } },
} as const;
export async function snapshot(memberId: string, actor?: string, tx: any = db) {
  const m = await tx.member.findUnique({ where: { id: memberId }, include });
  if (!m) throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
  let remaining = 0,
    openOffers = 0;
  const wants = m.wants.map((w: any) => {
    const offers = w.offers.map((o: any) => ({
      id: o.id,
      wantId: o.wantId,
      offerer: {
        id: o.offerer.id,
        name: o.offerer.name,
        color: o.offerer.color,
      },
      qty: o.qty,
      finish: o.finish,
      status: o.status,
      editable:
        o.offererId === actor &&
        o.status === "open",
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
    }));
    openOffers += offers.filter((o: any) => o.status === "open").length;
    const covered = 0;
    remaining += Math.max(0, w.qty - covered);
    return {
      id: w.id,
      scryfallId: w.scryfallId,
      cardName: w.cardName,
      imageUrl: w.imageUrl,
      setCode: w.setCode,
      collectorNo: w.collectorNo,
      rarity: w.rarity,
      colors: w.colors,
      typeLine: w.typeLine,
      qty: w.qty,
      foilPref: w.foilPref,
      anyVersion: w.anyVersion,
      printings: w.printings.map((printing: any) => ({
        id: printing.id,
        scryfallId: printing.scryfallId,
        cardName: printing.cardName,
        setCode: printing.setCode,
        collectorNo: printing.collectorNo,
        imageUrl: printing.imageUrl,
      })),
      targetPriceHkd: w.targetPriceHkd === null ? null : money(w.targetPriceHkd),
      offers,
      coveredQty: covered,
      remainingQty: Math.max(0, w.qty - covered),
    };
  });
  return {
    member: { id: m.id, name: m.name, color: m.color, revision: m.revision },
    wants,
    unresolvedImports: m.imports.flatMap((b: any) =>
      b.lines
        .filter((l: any) => l.state === "unresolved")
        .map((l: any) => ({
          id: l.id,
          batchId: b.id,
          lineNo: l.lineNo,
          rawText: l.rawText,
          parsedName: l.parsedName,
          qty: l.qty,
          reason: l.reason,
        })),
    ),
    total: {
      remainingCopies: remaining,
      openOffers,
    },
  };
}
export async function cardById(id: string) {
  const r = await fetch(
    `https://api.scryfall.com/cards/${encodeURIComponent(id)}`,
    {
      headers: { Accept: "application/json", "User-Agent": "TradeMTG/1.0" },
      cache: "no-store",
    },
  );
  if (!r.ok)
    throw new ApiError(
      503,
      "CARD_LOOKUP_UNAVAILABLE",
      "Card lookup is unavailable",
    );
  return cardDto(await r.json());
}
export function cardDto(c: any) {
  return {
    scryfallId: c.id,
    cardName: c.name,
    imageUrl:
      c.image_uris?.normal ?? c.card_faces?.[0]?.image_uris?.normal ?? null,
    setCode: c.set,
    collectorNo: c.collector_number,
    rarity: c.rarity,
    typeLine: c.type_line ?? null,
    colors: c.colors?.length
      ? c.colors
      : [...new Set((c.card_faces ?? []).flatMap((f: any) => f.colors ?? []))],
  };
}
export async function lockMember(tx: any, id: string) {
  await tx.$queryRaw`SELECT id FROM "Member" WHERE id = ${id}::uuid FOR UPDATE`;
}
const retryable = (e: any) =>
  e?.code === "P2034" || /deadlock/i.test(String(e?.message ?? ""));
export async function serializable<T>(work: () => Promise<T>) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await work();
    } catch (e) {
      if (!retryable(e)) throw e;
      if (attempt === 2)
        throw new ApiError(
          409,
          "RETRY_CONFLICT",
          "The list is busy; retry your change",
        );
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          15 + Math.floor(Math.random() * 35) * (attempt + 1),
        ),
      );
    }
  }
  throw new ApiError(
    409,
    "RETRY_CONFLICT",
    "The list is busy; retry your change",
  );
}
export type WantRow = { scryfallId: string; cardName: string; qty: number };
export function diffWantRows(before: WantRow[], after: WantRow[]) {
  const prev = new Map(before.map((w) => [w.scryfallId, w]));
  const next = new Map(after.map((w) => [w.scryfallId, w]));
  const added: WantRow[] = [];
  const removed: WantRow[] = [];
  const changed: (WantRow & { previousQty: number })[] = [];
  for (const [id, w] of next) {
    const old = prev.get(id);
    if (!old) added.push({ scryfallId: id, cardName: w.cardName, qty: w.qty });
    else if (old.qty !== w.qty)
      changed.push({
        scryfallId: id,
        cardName: w.cardName,
        qty: w.qty,
        previousQty: old.qty,
      });
  }
  for (const [id, w] of prev)
    if (!next.has(id))
      removed.push({ scryfallId: id, cardName: w.cardName, qty: w.qty });
  return { added, removed, changed };
}
const wantRowSelect = { scryfallId: true, cardName: true, qty: true } as const;
export async function memberMutation(
  owner: string,
  b: any,
  fn: (tx: any) => Promise<any>,
  opts?: { compact?: boolean; scope?: string },
) {
  common(b);
  return serializable(() =>
    db.$transaction(
      async (tx) => {
        await lockMember(tx, owner);
        const m = await tx.member.findUnique({ where: { id: owner } });
        if (!m) throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
        const old = await tx.mutationReceipt.findUnique({
          where: {
            memberId_requestId: { memberId: owner, requestId: b.requestId },
          },
        });
        const payloadHash = idempotencyHash(b, opts?.scope);
        if (old) {
          if (old.payloadHash !== payloadHash)
            throw new ApiError(
              409,
              "IDEMPOTENCY_KEY_REUSED",
              "Request ID was reused with a different payload",
            );
          return old.response;
        }
        if (m.revision !== b.expectedRevision)
          throw new ApiError(
            409,
            "REVISION_CONFLICT",
            "List changed; refresh and retry",
            { revision: m.revision },
          );
        const before = opts?.compact
          ? await tx.want.findMany({
              where: { memberId: owner },
              select: wantRowSelect,
            })
          : [];
        const result = await fn(tx);
        await tx.member.update({
          where: { id: owner },
          data: { revision: { increment: 1 } },
        });
        let value: Record<string, unknown>;
        if (opts?.compact) {
          const [after, unresolvedRows] = await Promise.all([
            tx.want.findMany({
              where: { memberId: owner },
              select: wantRowSelect,
            }),
            tx.importLine.findMany({
              where: { batch: { memberId: owner }, state: "unresolved" },
              select: { rawText: true, reason: true },
              orderBy: [{ batch: { createdAt: "asc" } }, { lineNo: "asc" }],
              take: 50,
            }),
          ]);
          value = {
            ...result,
            revision: m.revision + 1,
            ...diffWantRows(before, after),
            unresolved: unresolvedRows.map((l: any) => ({
              line: l.rawText,
              reason: l.reason ?? "No exact Scryfall match",
            })),
          };
        } else {
          const list = await snapshot(owner, b.actorMemberId, tx);
          value = { ...result, list, revision: list.member.revision };
        }
        await tx.mutationReceipt.create({
          data: {
            memberId: owner,
            requestId: b.requestId,
            payloadHash,
            response: value as Prisma.InputJsonValue,
          },
        });
        return value;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ),
  );
}
