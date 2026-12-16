export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import {
  db,
  fail,
  ApiError,
  cardById,
  memberMutation,
  parseQty,
  validUuid,
} from "../../../../lib/server";
const json = async (r: Request) => {
  try {
    return await r.json();
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Malformed JSON");
  }
};
export async function PUT(
  r: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const b = await json(r),
      id = (await params).id;
    if (!validUuid(id))
      throw new ApiError(400, "INVALID_ID", "Invalid import line ID");
    const line = await db.importLine.findUnique({
      where: { id },
      include: { batch: true },
    });
    if (!line)
      throw new ApiError(404, "LINE_NOT_FOUND", "Import line not found");
    if (b.actorMemberId !== line.batch.memberId)
      throw new ApiError(
        403,
        "OWNER_REQUIRED",
        "Only owner can repair imports",
      );
    if (!validUuid(b.scryfallId))
      throw new ApiError(422, "INVALID_ID", "Invalid card ID");
    const qty = parseQty(b.absoluteQty),
      card = await cardById(b.scryfallId);
    const response = await memberMutation(
      line.batch.memberId,
      b,
      async (tx) => {
        const fresh = await tx.importLine.findUnique({ where: { id } });
        if (!fresh)
          throw new ApiError(404, "LINE_NOT_FOUND", "Import line not found");
        if (fresh.state !== "unresolved")
          throw new ApiError(
            409,
            "IMPORT_LINE_CONSUMED",
            "Line was already consumed",
          );
        const active = await tx.offer.findMany({
          where: {
            want: {
              memberId: line.batch.memberId,
              scryfallId: card.scryfallId,
            },
            status: "open",
            qty: { gt: qty },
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
              memberId: line.batch.memberId,
              scryfallId: card.scryfallId,
            },
          },
          create: { memberId: line.batch.memberId, ...card, qty, anyVersion: true },
          update: { ...card, qty },
        });
        await tx.importLine.update({
          where: { id },
          data: { state: "resolved", resolvedScryfallId: card.scryfallId },
        });
        return {
          line: { id, state: "resolved", resolvedScryfallId: card.scryfallId },
        };
      },
      { scope: `PUT /api/import-lines/:id:${id}` },
    );
    return Response.json(response);
  } catch (e) {
    return fail(e);
  }
}
export async function DELETE(
  r: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const b = await json(r),
      id = (await params).id;
    if (!validUuid(id))
      throw new ApiError(400, "INVALID_ID", "Invalid import line ID");
    const line = await db.importLine.findUnique({
      where: { id },
      include: { batch: true },
    });
    if (!line)
      throw new ApiError(404, "LINE_NOT_FOUND", "Import line not found");
    const response = await memberMutation(
      line.batch.memberId,
      b,
      async (tx) => {
        const fresh = await tx.importLine.findUnique({ where: { id } });
        if (!fresh)
          throw new ApiError(404, "LINE_NOT_FOUND", "Import line not found");
        await tx.importLine.update({
          where: { id },
          data: { state: "ignored" },
        });
        return { deletedId: id };
      },
      { scope: `DELETE /api/import-lines/:id:${id}` },
    );
    return Response.json(response);
  } catch (e) {
    return fail(e);
  }
}
