import { ApiError, cardDto, hash } from "./server";
import { frontFaceName, nameKey, type ImportMode, type ParsedLine } from "./import-parser";
export type ResolvedLine = ParsedLine & {
  scryfallId?: string;
  card?: ReturnType<typeof cardDto>;
};
const key = (x: any) => JSON.stringify(Object.fromEntries(Object.entries(x).map(([k,v])=>[k,typeof v==="string"?v.toLocaleLowerCase("en-US"):v])));
export function importNamesMatch(parsedName: string, foundName: string) {
  const parsed = nameKey(parsedName);
  const found = nameKey(foundName);
  return found === parsed || found.startsWith(`${parsed} // `);
}
export async function cardsByIds(
  ids: string[],
): Promise<Map<string, ReturnType<typeof cardDto>>> {
  const unique = [...new Set(ids)];
  const cards = new Map<string, ReturnType<typeof cardDto>>();
  for (let offset = 0; offset < unique.length; offset += 75) {
    if (offset > 0) await new Promise((resolve) => setTimeout(resolve, 110));
    const chunk = unique.slice(offset, offset + 75);
    const response = await fetch("https://api.scryfall.com/cards/collection", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Accept: "application/json",
        "User-Agent": "TradeMTG/1.0",
      },
      body: JSON.stringify({
        identifiers: chunk.map((id) => ({ id })),
      }),
      cache: "no-store",
    });
    if (!response.ok)
      throw new ApiError(
        503,
        "CARD_LOOKUP_UNAVAILABLE",
        "Card lookup is unavailable",
      );
    const body = await response.json();
    for (const card of body.data ?? []) {
      const dto = cardDto(card);
      cards.set(dto.scryfallId, dto);
    }
  }
  if (unique.some((id) => !cards.has(id)))
    throw new ApiError(
      503,
      "CARD_LOOKUP_UNAVAILABLE",
      "Card lookup is unavailable",
    );
  return cards;
}
async function lookup(identifiers: any[]) {
  const out = new Map<string, any>();
  const cards: any[] = [];
  for (let i = 0; i < identifiers.length; i += 75) {
    const chunk = identifiers.slice(i, i + 75),
      r = await fetch("https://api.scryfall.com/cards/collection", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Accept: "application/json",
          "User-Agent": "TradeMTG/1.0",
        },
        body: JSON.stringify({ identifiers: chunk }),
        cache: "no-store",
      });
    if (!r.ok)
      throw new ApiError(
        503,
        "CARD_LOOKUP_UNAVAILABLE",
        "Card lookup is unavailable",
      );
    const body = await r.json();
    for (const c of body.data ?? []) {
      cards.push(c);
      out.set(key({ set: c.set, collector_number: c.collector_number }), c);
      out.set(key({ name: c.name, set: c.set }), c);
      out.set(key({ name: c.name }), c);
    }
  }
  for (const c of cards) {
    const front = frontFaceName(c.name);
    if (front !== c.name) {
      const withSet = key({ name: front, set: c.set }),
        bare = key({ name: front });
      if (!out.has(withSet)) out.set(withSet, c);
      if (!out.has(bare)) out.set(bare, c);
    }
  }
  return out;
}
export async function resolveImportLines(
  lines: ParsedLine[],
): Promise<ResolvedLine[]> {
  const result: ResolvedLine[] = lines.map((x) => ({ ...x }));
  const candidates = result
    .map((line, index) => ({ line, index }))
    .filter(
      (x) => x.line.state === "unresolved" && x.line.parsedName && x.line.qty,
    );
  for (const make of [
    (l: ResolvedLine) =>
      l.setCode && l.collectorNo
        ? { set: l.setCode, collector_number: l.collectorNo }
        : null,
    (l: ResolvedLine) =>
      l.setCode
        ? { name: frontFaceName(l.parsedName!), set: l.setCode }
        : null,
    (l: ResolvedLine) => ({ name: frontFaceName(l.parsedName!) }),
  ]) {
    const pending = candidates.filter((x) => !result[x.index].scryfallId),
      unique = [
        ...new Map(
          pending
            .map((x) => {
              const id = make(x.line);
              return id ? [key(id), id] : null;
            })
            .filter(Boolean) as [string, any][],
        ).values(),
      ];
    if (!unique.length) continue;
    const found = await lookup(unique);
    for (const x of pending) {
      const id = make(x.line),
        card = id && found.get(key(id));
      if (card && importNamesMatch(x.line.parsedName!, card.name)) {
        result[x.index].scryfallId = card.id;
        result[x.index].card = cardDto(card);
      }
    }
  }
  return result;
}
export function importTargets(
  current: Record<string, number>,
  lines: { scryfallId?: string | null; qty?: number | null; state: string; op?: string | null }[],
  mode: ImportMode = "add",
) {
  const sums = new Map<string, number>();
  for (const l of lines)
    if (l.state === "unresolved" && l.scryfallId && l.qty) {
      const delta = l.op === "remove" ? -l.qty : l.qty;
      sums.set(l.scryfallId, (sums.get(l.scryfallId) ?? 0) + delta);
    }
  return [...sums].map(([scryfallId, importQty]) => {
    const currentQty = current[scryfallId] ?? 0;
    const targetQty =
      mode === "replace"
        ? importQty
        : mode === "diff"
          ? Math.max(0, currentQty + importQty)
          : currentQty + importQty;
    if (targetQty > 9999)
      throw new ApiError(422, "QTY_OUT_OF_RANGE", "Resulting quantity exceeds 9999");
    return {
      scryfallId,
      currentQty,
      importQty,
      targetQty,
    };
  });
}

export function parseImportMode(value: unknown): ImportMode {
  if (value === undefined || value === null || value === "") return "add";
  if (value === "add" || value === "replace" || value === "diff") return value;
  throw new ApiError(422, "INVALID_IMPORT_MODE", "mode must be add, replace, or diff");
}

export type ImportCard = ReturnType<typeof cardDto>;
export type ExistingWantForPlan = {
  scryfallId: string;
  cardName: string;
  qty: number;
  offers?: { status: string; qty: number }[];
};
export type CardQtyChange = { scryfallId: string; cardName: string; qty: number };
export type CardQtyDelta = { scryfallId: string; cardName: string; from: number; to: number };
export type UnresolvedImportLine = {
  lineNo: number;
  rawText: string;
  parsedName: string | null;
  reason: string;
  code: string;
};

export function planImportChanges(
  mode: ImportMode,
  existing: ExistingWantForPlan[],
  lines: ResolvedLine[],
) {
  const ops = new Map<string, { add: number; remove: number; card: ImportCard }>();
  for (const l of lines) {
    if (l.state !== "unresolved" || !l.scryfallId || !l.qty || !l.card) continue;
    const entry = ops.get(l.scryfallId) ?? { add: 0, remove: 0, card: l.card };
    if (l.op === "remove") entry.remove += l.qty;
    else entry.add += l.qty;
    ops.set(l.scryfallId, entry);
  }

  const existingById = new Map(existing.map((w) => [w.scryfallId, w]));
  const added: CardQtyChange[] = [];
  const changed: CardQtyDelta[] = [];
  const removed: CardQtyChange[] = [];
  const keptWithOpenOffers: (CardQtyChange & { openOffers: number })[] = [];
  const targets = new Map<string, { card: ImportCard; qty: number }>();

  const unresolved: UnresolvedImportLine[] = lines
    .filter((l) => l.state === "unresolved" && !l.scryfallId)
    .map((l) => ({
      lineNo: l.lineNo,
      rawText: l.rawText,
      parsedName: l.parsedName ?? null,
      reason: l.reason ?? "No exact Scryfall match",
      code: l.code ?? "UNRESOLVED_LINE",
    }));

  if (mode === "replace") {
    for (const w of existing) {
      if (ops.has(w.scryfallId)) continue;
      const openOffers = (w.offers ?? []).filter((o) => o.status === "open").length;
      if (openOffers > 0) {
        keptWithOpenOffers.push({ scryfallId: w.scryfallId, cardName: w.cardName, qty: w.qty, openOffers });
      } else {
        removed.push({ scryfallId: w.scryfallId, cardName: w.cardName, qty: w.qty });
      }
    }
  }

  for (const [scryfallId, op] of ops) {
    const cur = existingById.get(scryfallId);
    const openOfferQty = (cur?.offers ?? [])
      .filter((o) => o.status === "open")
      .reduce((max, o) => Math.max(max, o.qty), 0);
    if (mode === "diff") {
      const next = Math.max(0, (cur?.qty ?? 0) + op.add - op.remove);
      if (next > 9999)
        throw new ApiError(422, "QTY_OUT_OF_RANGE", `Resulting quantity for ${op.card.cardName} exceeds 9999`);
      if (next === 0) {
        if (cur) {
          if (openOfferQty > 0)
            throw new ApiError(409, "OFFER_QTY_CONFLICT", `Open offers exceed new quantity for ${cur.cardName}`);
          removed.push({ scryfallId, cardName: cur.cardName, qty: cur.qty });
        }
        continue;
      }
      if (next < openOfferQty)
        throw new ApiError(409, "OFFER_QTY_CONFLICT", `Open offers exceed new quantity for ${op.card.cardName}`);
      targets.set(scryfallId, { card: op.card, qty: next });
      if (!cur) added.push({ scryfallId, cardName: op.card.cardName, qty: next });
      else if (cur.qty !== next) changed.push({ scryfallId, cardName: op.card.cardName, from: cur.qty, to: next });
    } else {
      const next = mode === "replace" ? op.add : (cur?.qty ?? 0) + op.add;
      if (next > 9999)
        throw new ApiError(422, "QTY_OUT_OF_RANGE", `Resulting quantity for ${op.card.cardName} exceeds 9999`);
      if (next < openOfferQty)
        throw new ApiError(409, "OFFER_QTY_CONFLICT", `Open offers exceed new quantity for ${op.card.cardName}`);
      targets.set(scryfallId, { card: op.card, qty: next });
      if (!cur) added.push({ scryfallId, cardName: op.card.cardName, qty: next });
      else if (cur.qty !== next) changed.push({ scryfallId, cardName: op.card.cardName, from: cur.qty, to: next });
    }
  }

  return { added, removed, changed, keptWithOpenOffers, unresolved, targets };
}

export async function commitResolvedImport(
  tx: any,
  memberId: string,
  input: {
    requestId: string;
    text: string;
    mode: ImportMode;
    ignoreBasics: boolean;
    lines: ResolvedLine[];
  },
) {
  const existing: ExistingWantForPlan[] = await tx.want.findMany({
    where: { memberId },
    include: { offers: { select: { status: true, qty: true } } },
  });
  const plan = planImportChanges(input.mode, existing, input.lines);
  if (plan.unresolved.length)
    throw new ApiError(
      422,
      "UNRESOLVED_LINES",
      "Import contains unmatched lines; resolve them or stage without commit",
      { unmatched: plan.unresolved },
    );

  const batch = await tx.importBatch.create({
    data: {
      memberId,
      requestId: input.requestId,
      contentHash: hash({ text: input.text, mode: input.mode, ignoreBasics: input.ignoreBasics }),
      mode: input.mode,
      lines: {
        create: input.lines.map((l) => ({
          lineNo: l.lineNo,
          rawText: l.rawText,
          parsedName: l.parsedName,
          qty: l.qty,
          op: l.op ?? null,
          setCode: l.setCode,
          collectorNo: l.collectorNo,
          reason: l.state === "unresolved" && !l.scryfallId ? (l.reason ?? "No exact Scryfall match") : null,
          state: l.state === "ignored" ? "ignored" : "resolved",
          resolvedScryfallId: l.scryfallId ?? null,
        })),
      },
    },
  });

  if (plan.removed.length)
    await tx.want.deleteMany({
      where: { memberId, scryfallId: { in: plan.removed.map((r) => r.scryfallId) } },
    });
  for (const [scryfallId, target] of plan.targets) {
    await tx.want.upsert({
      where: { memberId_scryfallId: { memberId, scryfallId } },
      create: { memberId, ...target.card, qty: target.qty, anyVersion: true },
      update: { ...target.card, qty: target.qty },
    });
  }
  return { batchId: batch.id, keptWithOpenOffers: plan.keptWithOpenOffers };
}
export function validateImportCommit(
  items: { scryfallId: string; qty: number }[],
  lines: {
    id: string;
    resolvedScryfallId: string | null;
    qty: number | null;
    state: string;
    op?: string | null;
  }[],
  mode: ImportMode = "add",
) {
  const targets = importTargets(
    {},
    lines.map((x) => ({
      scryfallId: x.resolvedScryfallId,
      qty: x.qty,
      state: x.state,
      op: x.op,
    })),
    mode,
  );
  const byId = new Map(targets.map((x) => [x.scryfallId, x.importQty]));
  if (items.length !== byId.size || items.some((x) => !byId.has(x.scryfallId)))
    throw new ApiError(
      409,
      "IMPORT_LINES_CHANGED",
      "Import lines no longer match this commit",
    );
  return byId;
}
