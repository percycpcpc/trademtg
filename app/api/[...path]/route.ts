export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import {
  ApiError,
  cardById,
  cardDto,
  common,
  db,
  fail,
  hash,
  lockMember,
  memberMutation,
  money,
  normalizeName,
  palette,
  parseFinish,
  parseBorrowBody,
  parseBorrowStatus,
  parseFoilPref,
  parseQty,
  parseTargetPrice,
  serializable,
  snapshot,
  validUuid,
  validateBorrowParties,
} from "../../../lib/server";
import {
  decodeTradeCursor,
  encodeTradeCursor,
  paginationLimit,
  tradeSnapshotQuantities,
} from "../../../lib/trades-borrowed";
import { nameKey, parseImport } from "../../../lib/import-parser";
import {
  cardsByIds,
  commitResolvedImport,
  importTargets,
  parseImportMode,
  planImportChanges,
  resolveImportLines,
  validateImportCommit,
} from "../../../lib/import-service";
import { isRestrictForeignKeyError } from "../../../lib/prisma-errors";
import { lookupCardPrices, normalizePriceIds } from "../../../lib/card-prices";
import type { Want } from "../../../lib/client-types";
import {
  buildExportText,
  ExportParamError,
  filterWantsForExport,
  parseExportQuery,
  sortWantsForExport,
} from "../../../lib/wantlist-export";
const json = async (r: NextRequest) => {
  try {
    return await r.json();
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Malformed JSON");
  }
};
const memberTx = memberMutation;
const party = (member: any) => ({
  id: member.id,
  name: member.name,
  color: member.color,
});
const tradeDto = (trade: any, memberId: string) => ({
  id: trade.id,
  offerId: trade.offerId,
  sourceOfferId: trade.sourceOfferId,
  buyerId: trade.buyerId,
  sellerId: trade.sellerId,
  scryfallId: trade.scryfallId,
  cardName: trade.cardName,
  imageUrl: trade.imageUrl,
  setCode: trade.setCode,
  collectorNo: trade.collectorNo,
  rarity: trade.rarity,
  finish: trade.finish,
  qty: trade.qty,
  deductedQty: trade.deductedQty,
  finishedAt: trade.finishedAt.toISOString(),
  counterparty: party(trade.buyerId === memberId ? trade.seller : trade.buyer),
});
const borrowDto = (borrow: any, memberId: string) => ({
  id: borrow.id,
  scryfallId: borrow.scryfallId,
  cardName: borrow.cardName,
  imageUrl: borrow.imageUrl,
  qty: borrow.qty,
  borrowerId: borrow.borrowerId,
  lenderId: borrow.lenderId,
  status: borrow.status,
  createdAt: borrow.createdAt.toISOString(),
  returnedAt: borrow.returnedAt?.toISOString() ?? null,
  otherParty: party(borrow.borrowerId === memberId ? borrow.lender : borrow.borrower),
});
async function importReport(
  memberId: string,
  batch: any,
  cards = new Map<string, ReturnType<typeof cardDto>>(),
) {
  const wants = await db.want.findMany({
    where: { memberId },
    select: { scryfallId: true, qty: true },
  });
  const current = Object.fromEntries(wants.map((x) => [x.scryfallId, x.qty]));
  const lines = batch.lines.map((line: any) => ({
    ...line,
    scryfallId: line.resolvedScryfallId,
  }));
  const proposed = importTargets(current, lines, batch.mode ?? "add");
  // Initial staging already resolved canonical metadata. Replayed reviews fetch
  // missing printings in collection batches rather than one request per card.
  const missing = proposed.filter((item) => !cards.has(item.scryfallId));
  for (let offset = 0; offset < missing.length; offset += 75) {
    if (offset) await new Promise((resolve) => setTimeout(resolve, 110));
    const response = await fetch("https://api.scryfall.com/cards/collection", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Accept: "application/json",
        "User-Agent": "TradeMTG/1.0",
      },
      body: JSON.stringify({
        identifiers: missing
          .slice(offset, offset + 75)
          .map((item) => ({ id: item.scryfallId })),
      }),
      cache: "no-store",
    });
    if (!response.ok)
      throw new ApiError(
        503,
        "CARD_LOOKUP_UNAVAILABLE",
        "Couldn?t check these cards. Try again.",
      );
    for (const card of (await response.json()).data ?? [])
      cards.set(card.id, cardDto(card));
  }
  if (proposed.some((item) => !cards.has(item.scryfallId)))
    throw new ApiError(
      503,
      "CARD_LOOKUP_UNAVAILABLE",
      "Couldn?t check these cards. Try again.",
    );
  return {
    batchId: batch.id,
    baseRevision: (
      await db.member.findUniqueOrThrow({ where: { id: memberId } })
    ).revision,
    lines,
    proposedItems: proposed.map((item) => ({
      ...item,
      card: cards.get(item.scryfallId)!,
    })),
  };
}
export async function GET(
  r: NextRequest,
  c: { params: Promise<{ path: string[] }> },
) {
  try {
    const p = (await c.params).path;
    if (p.join("/") === "members")
      return Response.json({
        members: await db.member.findMany({
          select: { id: true, name: true, color: true, revision: true },
          orderBy: { name: "asc" },
        }),
      });
    if (p.join("/") === "health") {
      await db.$queryRaw`SELECT 1`;
      return Response.json({ status: "ok" });
    }
    if (p.join("/") === "cards/prices") {
      const ids = normalizePriceIds(r.nextUrl.searchParams.get("ids"));
      return Response.json(await lookupCardPrices(ids), {
        headers: { "Cache-Control": "public, max-age=300" },
      });
    }
    if (p[0] === "members" && p.length === 2) {
      if (!validUuid(p[1]))
        throw new ApiError(400, "INVALID_ID", "Invalid member ID");
      if (r.nextUrl.searchParams.get("compact") === "1") {
        const m = await db.member.findUnique({
          where: { id: p[1] },
          select: {
            id: true,
            name: true,
            revision: true,
            wants: {
              select: { cardName: true, qty: true, scryfallId: true },
              orderBy: { cardName: "asc" },
            },
          },
        });
        if (!m) throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
        return Response.json({
          member: { id: m.id, name: m.name, revision: m.revision },
          wants: m.wants.map((w) => ({ name: w.cardName, qty: w.qty, scryfallId: w.scryfallId })),
        });
      }
      return Response.json(
        await snapshot(
          p[1],
          r.nextUrl.searchParams.get("actorMemberId") ?? undefined,
        ),
      );
    }
    if (p[0] === "members" && p[2] === "trades" && p.length === 3) {
      if (!validUuid(p[1]))
        throw new ApiError(400, "INVALID_ID", "Invalid member ID");
      const member = await db.member.findUnique({ where: { id: p[1] }, select: { id: true } });
      if (!member) throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
      const limit = paginationLimit(r.nextUrl.searchParams.get("limit"));
      const rawCursor = r.nextUrl.searchParams.get("cursor");
      const cursor = decodeTradeCursor(rawCursor);
      if (rawCursor && (!cursor || !validUuid(cursor)))
        throw new ApiError(400, "INVALID_CURSOR", "Invalid trade cursor");
      const rows = await db.trade.findMany({
        where: { OR: [{ buyerId: p[1] }, { sellerId: p[1] }] },
        include: { buyer: true, seller: true },
        orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        take: limit + 1,
      });
      const hasMore = rows.length > limit;
      const page = rows.slice(0, limit);
      return Response.json({
        trades: page.map((trade) => tradeDto(trade, p[1])),
        nextCursor: hasMore ? encodeTradeCursor(page.at(-1)!.id) : null,
      });
    }
    if (p[0] === "members" && p[2] === "deliveries" && p.length === 3) {
      if (!validUuid(p[1]))
        throw new ApiError(400, "INVALID_ID", "Invalid member ID");
      const member = await db.member.findUnique({ where: { id: p[1] }, select: { id: true } });
      if (!member) throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
      const offers = await db.offer.findMany({
          where: { offererId: p[1], status: "open" },
          include: { want: { include: { member: true } } },
          orderBy: [{ updatedAt: "desc" }],
        });
      return Response.json({
        deliveries: offers.map((offer) => ({
          offerId: offer.id,
          wantId: offer.wantId,
          buyer: party(offer.want.member),
          scryfallId: offer.want.scryfallId,
          anyVersion: offer.want.anyVersion,
          cardName: offer.want.cardName,
          imageUrl: offer.want.imageUrl,
          setCode: offer.want.setCode,
          collectorNo: offer.want.collectorNo,
          qty: offer.qty,
          finish: offer.finish,
          updatedAt: offer.updatedAt.toISOString(),
        })),
      });
    }
    if (p[0] === "members" && p[2] === "borrows" && p.length === 3) {
      if (!validUuid(p[1]))
        throw new ApiError(400, "INVALID_ID", "Invalid member ID");
      const member = await db.member.findUnique({ where: { id: p[1] }, select: { id: true } });
      if (!member) throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
      const rows = await db.borrow.findMany({
        where: { OR: [{ borrowerId: p[1] }, { lenderId: p[1] }] },
        include: { borrower: true, lender: true },
        orderBy: [{ status: "asc" }, { createdAt: "desc" }, { id: "desc" }],
      });
      return Response.json({ borrows: rows.map((borrow) => borrowDto(borrow, p[1])) });
    }
    if (p[0] === "members" && p[2] === "export") {
      if (!validUuid(p[1]))
        throw new ApiError(400, "INVALID_ID", "Invalid member ID");
      let exportQuery;
      try {
        exportQuery = parseExportQuery(r.nextUrl.searchParams);
      } catch (e) {
        if (e instanceof ExportParamError)
          throw new ApiError(e.status, e.code, e.message);
        throw e;
      }
      const list = await snapshot(p[1]);
      const wants = sortWantsForExport(
        filterWantsForExport(list.wants as Want[], exportQuery.filter),
        exportQuery.sort,
      );
      if (r.nextUrl.searchParams.get("format") === "json") {
        return Response.json({
          member: { id: list.member.id, name: list.member.name, revision: list.member.revision },
          wants: wants.map((w: any) => ({ name: w.cardName, qty: w.qty, scryfallId: w.scryfallId })),
          unresolved: list.unresolvedImports.map((l: any) => ({
            lineNo: l.lineNo,
            line: l.rawText,
            reason: l.reason ?? "No exact Scryfall match",
          })),
        });
      }
      const body = buildExportText(wants, list.unresolvedImports, exportQuery.filter.kind);
      return new Response(body, {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "content-disposition": `attachment; filename="${list.member.name.replace(/[^a-z0-9_-]/gi, "_")}-wants.txt"`,
        },
      });
    }
    if (p[0] === "members" && p[2] === "imports" && p[3]) {
      if (!validUuid(p[1]) || !validUuid(p[3]))
        throw new ApiError(400, "INVALID_ID", "Invalid member or import ID");
      const batch = await db.importBatch.findFirst({
        where: { id: p[3], memberId: p[1] },
        include: { lines: true },
      });
      if (!batch)
        throw new ApiError(404, "IMPORT_NOT_FOUND", "Import not found");
      return Response.json(await importReport(p[1], batch));
    }
    if (p.join("/") === "cards/autocomplete") {
      const q = r.nextUrl.searchParams.get("q") ?? "";
      const x = await fetch(
        `https://api.scryfall.com/cards/autocomplete?q=${encodeURIComponent(q)}`,
        { headers: { "User-Agent": "TradeMTG/1.0" } },
      );
      if (!x.ok)
        throw new ApiError(
          503,
          "CARD_LOOKUP_UNAVAILABLE",
          "Autocomplete unavailable",
        );
      return Response.json({ names: (await x.json()).data });
    }
    if (p.join("/") === "cards/resolve") {
      const name = r.nextUrl.searchParams.get("name");
      if (!name) throw new ApiError(422, "INVALID_NAME", "Card name required");
      const set = r.nextUrl.searchParams.get("set");
      const x = await fetch(
        `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(name)}${set ? `&set=${encodeURIComponent(set)}` : ""}`,
        { headers: { "User-Agent": "TradeMTG/1.0" } },
      );
      if (!x.ok)
        throw new ApiError(
          x.status === 404 ? 422 : 503,
          x.status === 404 ? "CARD_NOT_FOUND" : "CARD_LOOKUP_UNAVAILABLE",
          "Card could not be resolved",
        );
      return Response.json({ card: cardDto(await x.json()) });
    }
    if (p.join("/") === "cards/prints") {
      const name = r.nextUrl.searchParams.get("name")?.trim();
      if (!name) throw new ApiError(422, "INVALID_NAME", "Card name required");
      const query = `!"${name}" unique:prints`;
      const prints: Array<
        ReturnType<typeof cardDto> & {
          setName: string;
          releasedAt: string;
          finishes: string[];
        }
      > = [];
      let nextUrl: string | null =
        `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&order=released&dir=desc`;
      for (let page = 0; page < 3 && nextUrl; page++) {
        if (page > 0) await new Promise((resolve) => setTimeout(resolve, 110));
        const x: Response = await fetch(nextUrl, {
          headers: { "User-Agent": "TradeMTG/1.0" },
          cache: "no-store",
        });
        if (!x.ok) {
          if (page === 0 && x.status === 404)
            return Response.json({ prints: [] });
          throw new ApiError(
            503,
            "CARD_LOOKUP_UNAVAILABLE",
            "Card could not be resolved",
          );
        }
        const payload: {
          data?: any[];
          has_more?: boolean;
          next_page?: string;
        } = await x.json();
        for (const card of payload.data ?? []) {
          prints.push({
            ...cardDto(card),
            setName: card.set_name ?? "",
            releasedAt: card.released_at ?? "",
            finishes: card.finishes ?? [],
          });
        }
        nextUrl = payload.has_more && payload.next_page ? payload.next_page : null;
      }
      return Response.json({ prints });
    }
    throw new ApiError(404, "NOT_FOUND", "Route not found");
  } catch (e) {
    const response = fail(e);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
export async function POST(
  r: NextRequest,
  c: { params: Promise<{ path: string[] }> },
) {
  try {
    const p = (await c.params).path,
      b = await json(r);
    if (p.join("/") === "members") {
      const n = normalizeName(b.name),
        all = await db.member.findMany({ select: { color: true } });
      const counts = palette.map(
          (x) => all.filter((m) => m.color === x).length,
        ),
        color = palette[counts.indexOf(Math.min(...counts))];
      try {
        return Response.json(
          {
            member: await db.member.create({
              data: { ...n, color },
              select: { id: true, name: true, color: true, revision: true },
            }),
          },
          { status: 201 },
        );
      } catch (e: any) {
        if (e.code === "P2002") {
          const existing = await db.member.findUnique({
            where: { nameKey: n.nameKey },
          });
          throw new ApiError(409, "NAME_EXISTS", "That member already exists", {
            member: existing,
          });
        }
        throw e;
      }
    }
    if (p.join("/") === "borrows") {
      common(b);
      const input = parseBorrowBody(b);
      const card = await cardById(input.scryfallId);
      return Response.json(
        await memberTx(
          input.borrowerId,
          b,
          async (tx) => {
            const borrow = await tx.borrow.create({
              data: {
                borrowerId: input.borrowerId,
                lenderId: input.lenderId,
                scryfallId: input.scryfallId,
                cardName: card.cardName,
                imageUrl: card.imageUrl,
                qty: input.qty,
              },
              include: { borrower: true, lender: true },
            });
            return { borrow: borrowDto(borrow, input.borrowerId) };
          },
          { scope: `POST /api/borrows:${input.borrowerId}` },
        ),
        { status: 201 },
      );
    }
    if (p.join("/") === "borrows/import") {
      common(b);
      const { borrowerId, lenderId } = validateBorrowParties(b.borrowerId, b.lenderId);
      if (typeof b.text !== "string" || !b.text.trim())
        throw new ApiError(422, "INVALID_IMPORT", "Paste at least one card line");
      const lines = await resolveImportLines(parseImport(b.text));
      const resolved = lines.filter(
        (line) => line.state === "unresolved" && line.scryfallId && line.card && line.qty,
      );
      const skipped = lines
        .filter((line) => line.state === "unresolved" && !line.scryfallId)
        .map((line) => ({
          line: line.rawText,
          reason: line.reason ?? (line.parsedName ? "No exact Scryfall match" : "Invalid line"),
        }));
      return Response.json(
        await memberTx(
          borrowerId,
          b,
          async (tx) => {
            const lender = await tx.member.findUnique({ where: { id: lenderId }, select: { id: true } });
            if (!lender) throw new ApiError(404, "MEMBER_NOT_FOUND", "Lender not found");
            if (resolved.length)
              await tx.borrow.createMany({
                data: resolved.map((line) => ({
                  borrowerId,
                  lenderId,
                  scryfallId: line.scryfallId!,
                  cardName: line.card!.cardName,
                  imageUrl: line.card!.imageUrl,
                  qty: line.qty!,
                  status: "outstanding" as const,
                })),
              });
            return { added: resolved.length, skipped };
          },
          { scope: `POST /api/borrows/import:${borrowerId}` },
        ),
        { status: 201 },
      );
    }
    if (p[0] === "members" && p[2] === "imports") {
      if (!validUuid(p[1]))
        throw new ApiError(400, "INVALID_ID", "Invalid member ID");
      const dryRun = r.nextUrl.searchParams.get("dryRun") === "1" || b.dryRun === true;
      const commit = !dryRun && (b.commit === true || r.nextUrl.searchParams.get("commit") === "1");
      const ignoreBasics = b.ignoreBasics === true || r.nextUrl.searchParams.get("ignoreBasics") === "1";
      const mode = parseImportMode(b.mode ?? r.nextUrl.searchParams.get("mode"));
      if (!validUuid(b.actorMemberId))
        throw new ApiError(401, "ACTOR_REQUIRED", "actorMemberId is required");
      if (b.actorMemberId !== p[1] && !dryRun)
        throw new ApiError(
          403,
          "OWNER_REQUIRED",
          "Only the list owner can import",
        );
      if (!validUuid(b.requestId) || typeof b.text !== "string")
        throw new ApiError(
          400,
          "INVALID_REQUEST",
          "requestId and text required",
        );
      const contentHash = hash({ text: b.text, mode, ignoreBasics });

      if (dryRun) {
        const member = await db.member.findUnique({
          where: { id: p[1] },
          select: { revision: true },
        });
        if (!member) throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
        const lines = await resolveImportLines(parseImport(b.text, { mode, ignoreBasics }));
        const existing = await db.want.findMany({
          where: { memberId: p[1] },
          include: { offers: { select: { status: true, qty: true } } },
        });
        const plan = planImportChanges(mode, existing, lines);
        return Response.json({
          dryRun: true,
          revision: member.revision,
          mode,
          matched: lines
            .filter((l) => l.state === "unresolved" && l.scryfallId && l.card)
            .map((l) => ({
              lineNo: l.lineNo,
              rawText: l.rawText,
              qty: l.qty,
              op: l.op ?? "add",
              scryfallId: l.scryfallId,
              cardName: l.card!.cardName,
            })),
          unmatched: plan.unresolved,
          preview: {
            added: plan.added,
            removed: plan.removed,
            changed: plan.changed,
            keptWithOpenOffers: plan.keptWithOpenOffers,
          },
        });
      }

      const old = await db.importBatch.findUnique({
        where: {
          memberId_requestId: { memberId: p[1], requestId: b.requestId },
        },
        include: { lines: true },
      });
      if (old) {
        if (old.contentHash !== contentHash || old.mode !== mode)
          throw new ApiError(
            409,
            "IDEMPOTENCY_KEY_REUSED",
            "Request ID was reused with different import input",
          );
        const receipt = await db.mutationReceipt.findUnique({
          where: { memberId_requestId: { memberId: p[1], requestId: b.requestId } },
          select: { id: true },
        });
        if (commit) {
          if (!receipt)
            throw new ApiError(
              409,
              "IDEMPOTENCY_KEY_REUSED",
              "Request ID was already used to stage this import; commit the staged batch via PUT /api/members/{id}/wants or use a new requestId",
            );
          return Response.json(
            await memberTx(
              p[1],
              { ...b, mode, ignoreBasics, commit: true },
              async () => ({}),
              { compact: true, scope: `POST /api/members/:id/imports:${p[1]}` },
            ),
          );
        }
        if (receipt)
          throw new ApiError(
            409,
            "IDEMPOTENCY_KEY_REUSED",
            "Request ID was already used for a committed mutation",
          );
        return Response.json(await importReport(p[1], old));
      }

      if (commit) {
        const lines = await resolveImportLines(parseImport(b.text, { mode, ignoreBasics }));
        const result = await memberTx(
          p[1],
          { ...b, mode, ignoreBasics, commit: true },
          async (tx) => ({
            mode,
            ...(await commitResolvedImport(tx, p[1], {
              requestId: b.requestId,
              text: b.text,
              mode,
              ignoreBasics,
              lines,
            })),
          }),
          { compact: true, scope: `POST /api/members/:id/imports:${p[1]}` },
        );
        return Response.json(result, { status: 201 });
      }

      const existingReceipt = await db.mutationReceipt.findUnique({
        where: { memberId_requestId: { memberId: p[1], requestId: b.requestId } },
        select: { id: true },
      });
      if (existingReceipt)
        throw new ApiError(
          409,
          "IDEMPOTENCY_KEY_REUSED",
          "Request ID was already used for a committed mutation",
        );

      const memberExists = await db.member.findUnique({
        where: { id: p[1] },
        select: { id: true },
      });
      if (!memberExists)
        throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");

      const duplicate = await db.importBatch.findFirst({
        where: { memberId: p[1], contentHash },
      });
      if (duplicate && !b.importAgain) {
        const message =
          "This list was imported before; importing again adds quantities";
        return Response.json(
          {
            code: "IMPORT_DUPLICATE",
            message,
            duplicateWarning: true,
            error: { code: "IMPORT_DUPLICATE", message },
          },
          { status: 409 },
        );
      }
      const lines = await resolveImportLines(parseImport(b.text, { mode, ignoreBasics }));
      let batch: any;
      let replayed = false;
      try {
        const staged = await serializable(() =>
          db.$transaction(async (tx) => {
            await lockMember(tx, p[1]);
            const member = await tx.member.findUnique({
              where: { id: p[1] },
              select: { id: true },
            });
            if (!member)
              throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
            const txReceipt = await tx.mutationReceipt.findUnique({
              where: { memberId_requestId: { memberId: p[1], requestId: b.requestId } },
              select: { id: true },
            });
            if (txReceipt)
              throw new ApiError(
                409,
                "IDEMPOTENCY_KEY_REUSED",
                "Request ID was already used for a committed mutation",
              );
            const existingBatch = await tx.importBatch.findUnique({
              where: {
                memberId_requestId: { memberId: p[1], requestId: b.requestId },
              },
              include: { lines: true },
            });
            if (existingBatch) {
              if (existingBatch.contentHash !== contentHash || existingBatch.mode !== mode)
                throw new ApiError(
                  409,
                  "IDEMPOTENCY_KEY_REUSED",
                  "Request ID was reused with different import input",
                );
              return { batch: existingBatch, replayed: true };
            }
            const existingWants = await tx.want.findMany({
              where: { memberId: p[1] },
              select: { scryfallId: true, qty: true },
            });
            const currentWants = Object.fromEntries(
              existingWants.map((w: any) => [w.scryfallId, w.qty]),
            );
            importTargets(currentWants, lines, mode);
            const x = await tx.importBatch.create({
              data: {
                memberId: p[1],
                requestId: b.requestId,
                contentHash,
                mode,
                lines: {
                  create: lines.map((l) => ({
                    lineNo: l.lineNo,
                    rawText: l.rawText,
                    parsedName: l.parsedName,
                    qty: l.qty,
                    op: l.op ?? null,
                    setCode: l.setCode,
                    collectorNo: l.collectorNo,
                    reason: l.scryfallId
                      ? null
                      : (l.reason ??
                        (l.parsedName ? "No exact Scryfall match" : null)),
                    state: l.state,
                    resolvedScryfallId: l.scryfallId,
                  })),
                },
              },
              include: { lines: true },
            });
            await tx.member.update({
              where: { id: p[1] },
              data: { revision: { increment: 1 } },
            });
            return { batch: x, replayed: false };
          }),
        );
        batch = staged.batch;
        replayed = staged.replayed;
      } catch (e: any) {
        if (e?.code === "P2002") {
          const existingBatch = await db.importBatch.findUnique({
            where: {
              memberId_requestId: { memberId: p[1], requestId: b.requestId },
            },
            include: { lines: true },
          });
          const existingTxReceipt = await db.mutationReceipt.findUnique({
            where: { memberId_requestId: { memberId: p[1], requestId: b.requestId } },
            select: { id: true },
          });
          if (
            !existingBatch ||
            existingTxReceipt ||
            existingBatch.contentHash !== contentHash ||
            existingBatch.mode !== mode
          )
            throw new ApiError(
              409,
              "IDEMPOTENCY_KEY_REUSED",
              "Request ID was reused with different import input",
            );
          batch = existingBatch;
          replayed = true;
        } else {
          throw e;
        }
      }
      return Response.json(
        await importReport(
          p[1],
          batch,
          new Map(
            lines.flatMap((line) =>
              line.card && line.scryfallId
                ? [[line.scryfallId, line.card] as const]
                : [],
            ),
          ),
        ),
        { status: replayed ? 200 : 201 },
      );
    }
    if (p[0] === "wants" && p[2] === "printings" && p.length === 3) {
      if (!validUuid(p[1]) || !validUuid(b.scryfallId))
        throw new ApiError(422, "INVALID_PRINTING", "Choose a valid printing");
      const want = await db.want.findUnique({ where: { id: p[1] } });
      if (!want) throw new ApiError(404, "WANT_NOT_FOUND", "Want not found");
      if (b.actorMemberId !== want.memberId)
        throw new ApiError(403, "OWNER_REQUIRED", "Only the owner may manage acceptable printings");
      const lookup = await fetch(
        `https://api.scryfall.com/cards/${encodeURIComponent(b.scryfallId)}`,
        {
          headers: { Accept: "application/json", "User-Agent": "TradeMTG/1.0" },
          cache: "no-store",
        },
      );
      if (!lookup.ok)
        throw new ApiError(
          lookup.status === 404 ? 422 : 503,
          lookup.status === 404 ? "CARD_NOT_FOUND" : "CARD_LOOKUP_UNAVAILABLE",
          "Card could not be resolved",
        );
      const card = cardDto(await lookup.json());
      return Response.json(
        await memberTx(
          want.memberId,
          b,
          async (tx) => {
            const existing = await tx.wantPrinting.findFirst({
              where: { wantId: want.id, scryfallId: b.scryfallId },
            });
            if (existing) return {};
            const count = await tx.wantPrinting.count({ where: { wantId: want.id } });
            if (count >= 12)
              throw new ApiError(422, "TOO_MANY_PRINTINGS", "Choose up to 12 acceptable printings");
            await tx.wantPrinting.create({
              data: {
                wantId: want.id,
                scryfallId: card.scryfallId,
                cardName: card.cardName,
                setCode: card.setCode,
                collectorNo: card.collectorNo,
                imageUrl: card.imageUrl,
              },
            });
            return {};
          },
          { scope: `POST /api/wants/:id/printings:${want.id}` },
        ),
        { status: 201 },
      );
    }
    if (p[0] === "wants" && p[2] === "offers") {
      const want = await db.want.findUnique({
        where: { id: p[1] },
        include: { offers: true },
      });
      if (!want) throw new ApiError(404, "WANT_NOT_FOUND", "Want not found");
      if (b.actorMemberId !== b.offererId)
        throw new ApiError(
          403,
          "OFFERER_REQUIRED",
          "Acting member must be offerer",
        );
      if (b.offererId === want.memberId)
        throw new ApiError(
          400,
          "SELF_OFFER_NOT_ALLOWED",
          "You cannot make an offer on your own want",
        );
      return Response.json(
        await memberTx(
          want.memberId,
          b,
          async (tx) => {
            const currentWant = await tx.want.findUnique({
              where: { id: want.id },
              include: { offers: { where: { status: "open" } } },
            });
            if (!currentWant) throw new ApiError(404, "WANT_NOT_FOUND", "Want not found");
            const qty = parseQty(b.qty);
            if (qty > currentWant.qty)
              throw new ApiError(
                422,
                "OFFER_QTY_EXCEEDS_WANT",
                "Offer exceeds wanted quantity",
              );
            const finish = parseFinish(b.finish ?? "non-foil");
            const existing = await tx.offer.findFirst({
              where: {
                wantId: currentWant.id,
                offererId: b.offererId,
                status: { not: "done" },
              },
            });
            if (existing && existing.status !== "withdrawn")
              throw new ApiError(409, "OFFER_EXISTS", "Offer already exists");
            const offer = existing
              ? await tx.offer.update({
                  where: { id: existing.id },
                  data: { qty, finish, status: "open" },
                })
              : await tx.offer.create({
                  data: {
                    wantId: currentWant.id,
                    offererId: b.offererId,
                    qty,
                    finish,
                  },
                });
            return { offer };
          },
          { scope: `POST /api/wants/:id/offers:${want.id}` },
        ),
        { status: 201 },
      );
    }
    if (p[0] === "offers" && p[2] === "done" && p.length === 3) {
      common(b);
      const foundOffer = await db.offer.findUnique({
        where: { id: p[1] },
        include: { want: true },
      });
      const historical = foundOffer
        ? null
        : await db.trade.findFirst({ where: { sourceOfferId: p[1] } });
      const buyerId = foundOffer?.want.memberId ?? historical?.buyerId;
      if (!buyerId) throw new ApiError(404, "OFFER_NOT_FOUND", "Offer not found");
      if (b.actorMemberId !== buyerId && b.actorMemberId !== (foundOffer?.offererId ?? historical?.sellerId))
        throw new ApiError(403, "TRADE_PARTY_REQUIRED", "Only a trade party can finish it");
      return Response.json(
        await memberTx(
          buyerId,
          b,
          async (tx) => {
            const offer = await tx.offer.findUnique({ where: { id: p[1] } });
            if (!offer) throw new ApiError(409, "OFFER_ALREADY_FINISHED", "Offer was already finished");
            if (offer.status !== "open")
              throw new ApiError(409, "OFFER_NOT_OPEN", "Only an open offer can be finished");
            const want = await tx.want.findUnique({ where: { id: offer.wantId } });
            if (!want) throw new ApiError(409, "WANT_NOT_FOUND", "Want no longer exists");
            if (offer.offererId === want.memberId)
              throw new ApiError(400, "SELF_TRADE_NOT_ALLOWED", "You cannot finish a trade with yourself");
            const quantities = tradeSnapshotQuantities(offer.qty, want.qty);
            await tx.offer.update({ where: { id: offer.id }, data: { status: "done" } });
            const trade = await tx.trade.create({
              data: {
                offerId: offer.id,
                sourceOfferId: offer.id,
                buyerId: want.memberId,
                sellerId: offer.offererId,
                scryfallId: want.scryfallId,
                cardName: want.cardName,
                imageUrl: want.imageUrl,
                setCode: want.setCode,
                collectorNo: want.collectorNo,
                rarity: want.rarity,
                finish: offer.finish,
                ...quantities,
              },
              include: { buyer: true, seller: true },
            });
            const remaining = want.qty - quantities.deductedQty;
            if (remaining <= 0) await tx.want.delete({ where: { id: want.id } });
            else await tx.want.update({ where: { id: want.id }, data: { qty: remaining } });
            return { trade: tradeDto(trade, buyerId) };
          },
          { scope: `POST /api/offers/:id/done:${p[1]}` },
        ),
      );
    }
    throw new ApiError(404, "NOT_FOUND", "Route not found");
  } catch (e) {
    return fail(e);
  }
}
export async function PUT(
  r: NextRequest,
  c: { params: Promise<{ path: string[] }> },
) {
  try {
    const p = (await c.params).path,
      b = await json(r);
    if (p[0] === "wants" && p.length === 2) {
      if (!validUuid(p[1]) || typeof b.anyVersion !== "boolean")
        throw new ApiError(422, "INVALID_ANY_VERSION", "Any version must be true or false");
      const want = await db.want.findUnique({ where: { id: p[1] } });
      if (!want) throw new ApiError(404, "WANT_NOT_FOUND", "Want not found");
      if (b.actorMemberId !== want.memberId)
        throw new ApiError(403, "OWNER_REQUIRED", "Only the owner may change any version");
      return Response.json(
        await memberTx(
          want.memberId,
          b,
          async (tx) => {
            await tx.want.update({ where: { id: want.id }, data: { anyVersion: b.anyVersion } });
            return {};
          },
          { scope: `PUT /api/wants/:id:${want.id}` },
        ),
      );
    }
    if (p[0] === "wants" && p[2] === "printing" && p.length === 3) {
      if (!validUuid(p[1]) || !validUuid(b.scryfallId))
        throw new ApiError(422, "INVALID_PRINTING", "Choose a valid printing");
      const want = await db.want.findUnique({
        where: { id: p[1] },
        include: { offers: true },
      });
      if (!want) throw new ApiError(404, "WANT_NOT_FOUND", "Want not found");
      if (b.actorMemberId !== want.memberId)
        throw new ApiError(403, "OWNER_REQUIRED", "Only the owner may change the printing");
      const lookup = await fetch(`https://api.scryfall.com/cards/${encodeURIComponent(b.scryfallId)}`, {
        headers: { Accept: "application/json", "User-Agent": "TradeMTG/1.0" },
        cache: "no-store",
      });
      if (!lookup.ok)
        throw new ApiError(
          lookup.status === 404 ? 422 : 503,
          lookup.status === 404 ? "CARD_NOT_FOUND" : "CARD_LOOKUP_UNAVAILABLE",
          "Card could not be resolved",
        );
      const card = cardDto(await lookup.json());
      return Response.json(
        await memberTx(
          want.memberId,
          b,
          async (tx) => {
            const current = await tx.want.findUnique({
              where: { id: want.id },
              include: { offers: true },
            });
            if (!current) throw new ApiError(404, "WANT_NOT_FOUND", "Want not found");
            if (current.offers.some((o: any) => o.status === "open"))
              throw new ApiError(
                409,
                "OFFER_EXISTS",
                "Cannot change printing while an open offer exists",
              );
            if (nameKey(card.cardName) !== nameKey(current.cardName))
              throw new ApiError(
                422,
                "INVALID_PRINTING",
                "New printing must be for the same card",
              );
            const duplicate = await tx.want.findFirst({
              where: { memberId: current.memberId, scryfallId: b.scryfallId, id: { not: current.id } },
              select: { id: true },
            });
            if (duplicate)
              throw new ApiError(409, "DUPLICATE_PRINTING", "That printing is already on your list");
            await tx.want.update({
              where: { id: current.id },
              data: card,
            });
            return { wantId: current.id, printing: card };
          },
          { scope: `PUT /api/wants/:id/printing:${want.id}` },
        ),
      );
    }
    if (p[0] === "members" && p[2] === "wants") {
      if (!validUuid(p[1]))
        throw new ApiError(400, "INVALID_ID", "Invalid member ID");
      if (!Array.isArray(b.items))
        throw new ApiError(422, "INVALID_ITEMS", "items must be an array");
      if (b.actorMemberId !== p[1] && !b.items.every((x: any) => x && x.qty === 0))
        throw new ApiError(403, "OWNER_REQUIRED", "Only owner may add wants");
      const seen = new Set<string>();
      for (const x of b.items) {
        if (!x || typeof x !== "object" || !validUuid(x.scryfallId) || seen.has(x.scryfallId))
          throw new ApiError(
            422,
            "INVALID_ITEMS",
            "Invalid or duplicate card ID",
          );
        seen.add(x.scryfallId);
        parseQty(x.qty, true);
        if (x.foilPref !== undefined) parseFoilPref(x.foilPref);
        if (x.targetPriceHkd !== undefined) parseTargetPrice(x.targetPriceHkd);
      }
      const cards = await cardsByIds(
        b.items
          .filter((x: any) => x.qty > 0)
          .map((x: any) => x.scryfallId as string),
      );
      return Response.json(
        await memberTx(p[1], b, async (tx) => {
          let importLines: any[] = [];
          let batchMode: "add" | "replace" | "diff" = "add";
          let keptWithOpenOffers: { scryfallId: string; cardName: string; qty: number; openOffers: number }[] = [];
          if (b.importBatchId || b.resolveLineIds?.length) {
            if (
              !validUuid(b.importBatchId) ||
              !Array.isArray(b.resolveLineIds) ||
              !b.resolveLineIds.length
            )
              throw new ApiError(
                422,
                "INVALID_IMPORT_COMMIT",
                "Batch and contributing lines are required",
              );
            const batch = await tx.importBatch.findFirst({
              where: { id: b.importBatchId, memberId: p[1] },
              select: { mode: true },
            });
            batchMode = parseImportMode(batch?.mode);
            importLines = await tx.importLine.findMany({
              where: {
                id: { in: b.resolveLineIds },
                batchId: b.importBatchId,
                batch: { memberId: p[1] },
              },
            });
            if (
              importLines.length !== b.resolveLineIds.length ||
              importLines.some(
                (x: any) =>
                  x.state !== "unresolved" || !x.resolvedScryfallId || !x.qty,
              )
            )
              throw new ApiError(
                409,
                "IMPORT_LINES_CHANGED",
                "Import lines were already consumed or changed",
              );
            const contributions = validateImportCommit(b.items, importLines, batchMode);
            const existing = await tx.want.findMany({
              where:
                batchMode === "replace"
                  ? { memberId: p[1] }
                  : { memberId: p[1], scryfallId: { in: [...contributions.keys()] } },
              select: {
                scryfallId: true,
                cardName: true,
                qty: true,
                offers: { where: { status: "open" }, select: { qty: true } },
              },
            });
            const current = new Map<string, number>(
              existing.map((x: any) => [x.scryfallId, x.qty]),
            );
            for (const x of b.items) {
              const delta = contributions.get(x.scryfallId)!;
              const target =
                batchMode === "replace"
                  ? delta
                  : batchMode === "diff"
                    ? Math.max(0, (current.get(x.scryfallId) ?? 0) + delta)
                    : (current.get(x.scryfallId) ?? 0) + delta;
              if (x.qty !== target)
                throw new ApiError(
                  409,
                  "IMPORT_TARGET_CHANGED",
                  "Import target is stale",
                  { scryfallId: x.scryfallId, targetQty: target },
                );
            }
            if (batchMode === "replace") {
              const toRemove: string[] = [];
              for (const w of existing) {
                if (contributions.has(w.scryfallId)) continue;
                if (w.offers.length > 0)
                  keptWithOpenOffers.push({
                    scryfallId: w.scryfallId,
                    cardName: w.cardName,
                    qty: w.qty,
                    openOffers: w.offers.length,
                  });
                else toRemove.push(w.scryfallId);
              }
              if (toRemove.length)
                await tx.want.deleteMany({
                  where: { memberId: p[1], scryfallId: { in: toRemove } },
                });
            }
          }
          for (const x of b.items) {
            if (x.qty === 0) {
              if (b.importBatchId) {
                const active = await tx.offer.findMany({
                  where: {
                    want: { memberId: p[1], scryfallId: x.scryfallId },
                    status: "open",
                    qty: { gt: 0 },
                  },
                });
                if (active.length)
                  throw new ApiError(
                    409,
                    "OFFER_QTY_CONFLICT",
                    "Offers exceed new quantity",
                  );
              }
              await tx.want.deleteMany({
                where: { memberId: p[1], scryfallId: x.scryfallId },
              });
            } else {
              const card = cards.get(x.scryfallId)!;
              const active = await tx.offer.findMany({
                where: {
                  want: { memberId: p[1], scryfallId: x.scryfallId },
                  status: "open",
                  qty: { gt: x.qty },
                },
              });
              if (active.length)
                throw new ApiError(
                  409,
                  "OFFER_QTY_CONFLICT",
                  "Offers exceed new quantity",
                );
              await tx.want.upsert({
                where: {
                  memberId_scryfallId: {
                    memberId: p[1],
                    scryfallId: x.scryfallId,
                  },
                },
                create: {
                  memberId: p[1],
                  ...card,
                  qty: x.qty,
                  anyVersion: true,
                  ...(x.foilPref === undefined ? {} : { foilPref: x.foilPref }),
                  ...(x.targetPriceHkd === undefined ? {} : { targetPriceHkd: parseTargetPrice(x.targetPriceHkd) }),
                },
                update: {
                  ...card,
                  qty: x.qty,
                  ...(x.foilPref === undefined ? {} : { foilPref: x.foilPref }),
                  ...(x.targetPriceHkd === undefined ? {} : { targetPriceHkd: parseTargetPrice(x.targetPriceHkd) }),
                },
              });
            }
          }
          if (importLines.length)
            await tx.importLine.updateMany({
              where: { id: { in: b.resolveLineIds } },
              data: { state: "resolved" },
            });
          return { applied: b.items, resolvedLineIds: b.resolveLineIds ?? [], ...(keptWithOpenOffers.length ? { keptWithOpenOffers } : {}) };
        }, { compact: r.nextUrl.searchParams.get("compact") === "1" || b.compact === true, scope: `PUT /api/members/:id/wants:${p[1]}` }),
      );
    }
    if (p[0] === "offers") {
      const offer = await db.offer.findUnique({
        where: { id: p[1] },
        include: { want: { include: { offers: true } } },
      });
      if (!offer) throw new ApiError(404, "OFFER_NOT_FOUND", "Offer not found");
      if (b.actorMemberId !== offer.offererId)
        throw new ApiError(403, "OFFERER_REQUIRED", "Only offerer may edit");
      return Response.json(
        await memberTx(
          offer.want.memberId,
          b,
          async (tx) => {
            const current = await tx.offer.findUnique({
              where: { id: offer.id },
              include: { want: true },
            });
            if (!current) throw new ApiError(404, "OFFER_NOT_FOUND", "Offer not found");
            if (current.status !== "open")
              throw new ApiError(
                409,
                "OFFER_NOT_OPEN",
                "Only an open offer may be edited",
              );
            const qty = parseQty(b.qty);
            if (qty > current.want.qty)
              throw new ApiError(
                422,
                "OFFER_QTY_EXCEEDS_WANT",
                "Offer exceeds want",
              );
            const o = await tx.offer.update({
              where: { id: current.id },
              data: { qty, finish: parseFinish(b.finish ?? current.finish) },
            });
            return { offer: o };
          },
          { scope: `PUT /api/offers/:id:${offer.id}` },
        ),
      );
    }
    throw new ApiError(404, "NOT_FOUND", "Route not found");
  } catch (e) {
    return fail(e);
  }
}
export async function PATCH(
  r: NextRequest,
  c: { params: Promise<{ path: string[] }> },
) {
  try {
    const p = (await c.params).path,
      b = await json(r);
    if (p[0] === "borrows" && p.length === 2) {
      common(b);
      const status = parseBorrowStatus(b.status);
      const found = await db.borrow.findUnique({ where: { id: p[1] } });
      if (!found) throw new ApiError(404, "BORROW_NOT_FOUND", "Borrow entry not found");
      return Response.json(
        await memberTx(
          found.borrowerId,
          b,
          async (tx) => {
            const borrow = await tx.borrow.update({
              where: { id: found.id },
              data: { status, returnedAt: status === "returned" ? new Date() : null },
              include: { borrower: true, lender: true },
            });
            return { borrow: borrowDto(borrow, found.borrowerId) };
          },
          { scope: `PATCH /api/borrows/:id:${found.id}` },
        ),
      );
    }
    if (p[0] !== "offers" || p.length !== 2)
      throw new ApiError(404, "NOT_FOUND", "Route not found");
    const offer = await db.offer.findUnique({
      where: { id: p[1] },
      include: { want: { include: { offers: true } } },
    });
    if (!offer) throw new ApiError(404, "OFFER_NOT_FOUND", "Offer not found");
    if (b.actorMemberId !== offer.offererId)
      throw new ApiError(403, "OFFERER_REQUIRED", "Only offerer may edit");
    return Response.json(
      await memberTx(
        offer.want.memberId,
        b,
        async (tx) => {
          const current = await tx.offer.findUnique({
            where: { id: offer.id },
            include: { want: true },
          });
          if (!current) throw new ApiError(404, "OFFER_NOT_FOUND", "Offer not found");
          if (current.status !== "open")
            throw new ApiError(
              409,
              "OFFER_NOT_OPEN",
              "Only an open offer may be changed",
            );
          if (b.status === "withdrawn")
            return {
              offer: await tx.offer.update({
                where: { id: current.id },
                data: { status: "withdrawn" },
              }),
            };
          if (b.status !== undefined)
            throw new ApiError(422, "INVALID_STATUS", "Only withdrawal is supported");
          const qty = parseQty(b.qty);
          if (qty > current.want.qty)
            throw new ApiError(422, "OFFER_QTY_EXCEEDS_WANT", "Offer exceeds want");
          const updated = await tx.offer.update({
            where: { id: current.id },
            data: {
              qty,
              finish: parseFinish(b.finish ?? current.finish),
            },
          });
          return { offer: updated };
        },
        { scope: `PATCH /api/offers/:id:${offer.id}` },
      ),
    );
  } catch (e) {
    return fail(e);
  }
}
export async function DELETE(
  r: NextRequest,
  c: { params: Promise<{ path: string[] }> },
) {
  try {
    const p = (await c.params).path,
      b = await json(r);
    if (p[0] === "wants" && p[2] === "printings" && p.length === 4) {
      if (!validUuid(p[1]) || !validUuid(p[3]))
        throw new ApiError(400, "INVALID_ID", "Invalid printing ID");
      const want = await db.want.findUnique({ where: { id: p[1] } });
      if (!want) throw new ApiError(404, "WANT_NOT_FOUND", "Want not found");
      if (b.actorMemberId !== want.memberId)
        throw new ApiError(403, "OWNER_REQUIRED", "Only the owner may manage acceptable printings");
      return Response.json(
        await memberTx(
          want.memberId,
          b,
          async (tx) => {
            const printing = await tx.wantPrinting.findFirst({
              where: { id: p[3], wantId: want.id },
            });
            if (!printing)
              throw new ApiError(404, "PRINTING_NOT_FOUND", "Acceptable printing not found");
            await tx.wantPrinting.delete({ where: { id: printing.id } });
            return { deletedId: printing.id };
          },
          { scope: `DELETE /api/wants/:id/printings/:printingId:${want.id}/${p[3]}` },
        ),
      );
    }
    if (p[0] === "members" && p[2] === "import-lines" && p.length === 3) {
      if (!validUuid(p[1])) throw new ApiError(400, "INVALID_ID", "Invalid member ID");
      if (b.actorMemberId !== p[1])
        throw new ApiError(403, "OWNER_REQUIRED", "Only the owner may skip imported lines");
      return Response.json(
        await memberTx(
          p[1],
          b,
          async (tx) => {
            const result = await tx.importLine.updateMany({
              where: { batch: { memberId: p[1] }, state: "unresolved" },
              data: { state: "ignored" },
            });
            return { skipped: result.count };
          },
          { scope: `DELETE /api/members/:id/import-lines:${p[1]}` },
        ),
      );
    }
    if (p[0] === "wants") {
      const w = await db.want.findUnique({ where: { id: p[1] } });
      if (!w) throw new ApiError(404, "WANT_NOT_FOUND", "Want not found");
      return Response.json(
        await memberTx(
          w.memberId,
          b,
          async (tx) => {
            await tx.want.delete({ where: { id: w.id } });
            return { deletedId: w.id };
          },
          { scope: `DELETE /api/wants/:id:${w.id}` },
        ),
      );
    }
    if (p[0] === "offers") {
      const o = await db.offer.findUnique({
        where: { id: p[1] },
        include: { want: true },
      });
      if (!o) throw new ApiError(404, "OFFER_NOT_FOUND", "Offer not found");
      return Response.json(
        await memberTx(
          o.want.memberId,
          b,
          async (tx) => {
            await tx.offer.delete({ where: { id: o.id } });
            return { deletedId: o.id };
          },
          { scope: `DELETE /api/offers/:id:${o.id}` },
        ),
      );
    }
    if (p[0] === "import-lines") {
      const l = await db.importLine.findUnique({
        where: { id: p[1] },
        include: { batch: true },
      });
      if (!l)
        throw new ApiError(404, "LINE_NOT_FOUND", "Import line not found");
      return Response.json(
        await memberTx(
          l.batch.memberId,
          b,
          async (tx) => {
            await tx.importLine.update({
              where: { id: l.id },
              data: { state: "ignored" },
            });
            return { deletedId: l.id };
          },
          { scope: `DELETE /api/import-lines/:id:${l.id}` },
        ),
      );
    }
    if (p[0] === "members" && p.length === 2) {
      if (!validUuid(p[1]))
        throw new ApiError(400, "INVALID_ID", "Invalid member ID");
      common(b);
      try {
        const result = await serializable(() =>
          db.$transaction(
            async (tx) => {
              const initial = await tx.member.findUnique({
                where: { id: p[1] },
                include: { offers: { include: { want: true } } },
              });
              if (!initial)
                throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
              const idsToLock = [
                ...new Set([
                  p[1],
                  ...initial.offers.map((o) => o.want.memberId),
                ]),
              ].sort();
              for (const id of idsToLock) await lockMember(tx, id);
              const target = await tx.member.findUnique({
                where: { id: p[1] },
                include: { offers: { include: { want: true } } },
              });
              if (!target)
                throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
              if (target.revision !== b.expectedRevision)
                throw new ApiError(409, "REVISION_CONFLICT", "List changed", {
                  revision: target.revision,
                });
              const affected = [
                ...new Set(
                  target.offers
                    .map((o) => o.want.memberId)
                    .filter((x) => x !== target.id),
                ),
              ].sort();
              const locked = new Set(idsToLock);
              for (const id of affected) {
                if (!locked.has(id)) await lockMember(tx, id);
              }
              for (const id of affected) {
                await tx.member.update({
                  where: { id },
                  data: { revision: { increment: 1 } },
                });
              }
              await tx.member.delete({ where: { id: target.id } });
              return {
                deletedId: target.id,
                affectedMemberIds: affected,
              };
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
          ),
        );
        return Response.json(result);
      } catch (e: any) {
        if (e instanceof ApiError) throw e;
        console.error(
          "[member-delete] code=%s message=%s",
          e?.code,
          e?.message ?? e,
        );
        if (isRestrictForeignKeyError(e))
          throw new ApiError(
            409,
            "MEMBER_HISTORY_EXISTS",
            "This member cannot be deleted because trade or borrowing history references them",
          );
        throw e;
      }
    }
    throw new ApiError(404, "NOT_FOUND", "Route not found");
  } catch (e) {
    return fail(e);
  }
}
