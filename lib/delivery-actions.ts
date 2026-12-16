import type { CardPrice, DeliveryItem, List } from "./client-types";

export type ConfirmedDelivery = Pick<DeliveryItem, "offerId"|"wantId"|"scryfallId"|"cardName"|"imageUrl"|"setCode"|"collectorNo"|"qty"|"finish"|"anyVersion">;
export type DeliveryOperation = { offerId: string; body: string };

export function confirmedDeliveries(snapshot: List, offererId: string) {
  const items: ConfirmedDelivery[] = [];
  for (const want of snapshot.wants) for (const offer of want.offers)
    if (offer.status === "open" && offer.offerer.id === offererId)
      items.push({ offerId: offer.id, wantId: want.id, scryfallId: want.scryfallId, cardName: want.cardName, imageUrl: want.imageUrl,
        setCode: want.setCode, collectorNo: want.collectorNo, qty: offer.qty, finish: offer.finish, anyVersion: want.anyVersion });
  return { revision: snapshot.member.revision, items };
}

export function sameDeliveries(a: readonly Pick<DeliveryItem,"offerId"|"qty"|"finish"|"scryfallId">[], b: readonly ConfirmedDelivery[]) {
  const current = new Map(b.map((item) => [item.offerId, item]));
  return a.length === b.length && a.every((item) => {
    const other = current.get(item.offerId);
    return other && item.offerId === other.offerId && item.qty === other.qty && item.finish === other.finish && item.scryfallId === other.scryfallId;
  });
}

export function deliveryOperations(items: readonly ConfirmedDelivery[], actorMemberId: string, revision: number) {
  return items.map((item, index) => ({ offerId: item.offerId, body: JSON.stringify({
    actorMemberId, requestId: crypto.randomUUID(), expectedRevision: revision + index,
  }) }));
}

export async function runDeliveryOperations(
  operations: readonly DeliveryOperation[],
  startingRevision: number,
  send: (operation: DeliveryOperation) => Promise<{ revision: number }>,
  active: () => boolean = () => true,
  progress: (completed: number, total: number) => void = () => undefined,
) {
  let revision = startingRevision, completed = 0;
  for (const original of operations) {
    if (!active()) return { completed, revision, stopped: "actor" as const };
    const parsed = JSON.parse(original.body);
    const operation = parsed.expectedRevision === revision ? original : {
      ...original, body: JSON.stringify({ ...parsed, expectedRevision: revision }),
    };
    try {
      const result = await send(operation);
      revision = result.revision; completed++; progress(completed, operations.length);
    } catch (error) {
      return { completed, revision, stopped: "failure" as const, error, uncertain: operation };
    }
  }
  return { completed, revision, stopped: "complete" as const };
}

export type DeliveryRunOutcome = Awaited<ReturnType<typeof runDeliveryOperations>>;

export function describeDeliveryOutcome(
  outcome: DeliveryRunOutcome,
  confirmation: { buyer: { id: string; name: string }; items: readonly { qty: number }[] },
  httpStatus: number | null = null,
) {
  if (outcome.stopped === "complete") {
    return {
      result: {
        text: `Saved ${confirmation.items.reduce((sum, item) => sum + item.qty, 0)} cards delivered to ${confirmation.buyer.name}.`,
        error: false,
      },
      uncertain: undefined as { operation: DeliveryOperation; buyerId: string } | undefined,
      shouldInvalidate: outcome.completed > 0,
    };
  }
  if (outcome.stopped === "actor") {
    return {
      result: {
        text: `Completed ${outcome.completed} of ${confirmation.items.length} offers before switching member. Remaining deliveries have been refreshed.`,
        error: true,
      },
      uncertain: undefined as { operation: DeliveryOperation; buyerId: string } | undefined,
      shouldInvalidate: outcome.completed > 0,
    };
  }
  const uncertainFailure = httpStatus === null || httpStatus >= 500;
  return {
    result: {
      text:
        uncertainFailure && !outcome.completed
          ? "Completion could not be confirmed. Retry checking this operation."
          : `Completed ${outcome.completed} of ${confirmation.items.length} offers. Remaining deliveries have been refreshed.`,
      error: true,
    },
    uncertain:
      uncertainFailure && outcome.uncertain
        ? { operation: outcome.uncertain, buyerId: confirmation.buyer.id }
        : undefined,
    shouldInvalidate: outcome.completed > 0,
  };
}

export function describeUncertainRetryError(httpStatus: number | null) {
  const keepUncertain = httpStatus === null || httpStatus >= 500;
  return {
    keepUncertain,
    result: {
      text: keepUncertain
        ? "Completion could not be confirmed. Retry checking this operation."
        : "This offer or list changed elsewhere. Remaining deliveries have been refreshed.",
      error: true,
    },
  };
}

export function planPriceLoad(
  deliveries: readonly Pick<DeliveryItem, "scryfallId">[] | undefined,
  cache: ReadonlyMap<string, { price: CardPrice; expires: number }>,
  now: number,
  force = false,
) {
  const ids = [...new Set((deliveries ?? []).map((item) => item.scryfallId))];
  const cachedPrices: Record<string, CardPrice> = {};
  const missing: string[] = [];
  for (const id of ids) {
    const hit = cache.get(id);
    if (!force && hit && hit.expires > now) cachedPrices[id] = hit.price;
    else missing.push(id);
  }
  return {
    ids,
    cachedPrices,
    missing,
    nextState: missing.length > 0 ? ("loading" as const) : ("idle" as const),
  };
}

export function submissionGuard() {
  let busy = false;
  return { enter() { if (busy) return false; busy = true; return true; }, leave() { busy = false; }, get busy() { return busy; } };
}
