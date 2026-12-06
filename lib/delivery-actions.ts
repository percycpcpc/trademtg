import type { DeliveryItem, List } from "./client-types";

export type ConfirmedDelivery = Pick<DeliveryItem, "offerId"|"wantId"|"scryfallId"|"cardName"|"setCode"|"collectorNo"|"qty"|"finish"|"anyVersion">;
export type DeliveryOperation = { offerId: string; body: string };

export function confirmedDeliveries(snapshot: List, offererId: string) {
  const items: ConfirmedDelivery[] = [];
  for (const want of snapshot.wants) for (const offer of want.offers)
    if (offer.status === "open" && offer.offerer.id === offererId)
      items.push({ offerId: offer.id, wantId: want.id, scryfallId: want.scryfallId, cardName: want.cardName,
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

export function submissionGuard() {
  let busy = false;
  return { enter() { if (busy) return false; busy = true; return true; }, leave() { busy = false; }, get busy() { return busy; } };
}
