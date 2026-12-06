import { describe, expect, it, vi } from "vitest";
import { confirmedDeliveries, deliveryOperations, runDeliveryOperations, submissionGuard } from "./delivery-actions";
import type { List } from "./client-types";

const offer = (id: string, status: "open"|"withdrawn" = "open", offerer = "seller") => ({ id, wantId: "want", offerer: { id: offerer, name: "S", color: "red", revision: 0 }, qty: 2, finish: "foil" as const, status, editable: true, createdAt: "", updatedAt: "" });
const snapshot = { member: { id: "buyer", name: "B", color: "blue", revision: 7 }, wants: [{ id: "want", scryfallId: "card", cardName: "Card", imageUrl: null, setCode: "set", collectorNo: "1", rarity: "rare", colors: [], typeLine: null, qty: 2, foilPref: "either", anyVersion: false, printings: [], targetPriceHkd: null, offers: [offer("one"), offer("other", "open", "other"), offer("gone", "withdrawn")], coveredQty: 0, remainingQty: 2 }], unresolvedImports: [], total: { remainingCopies: 2, openOffers: 2 } } as List;
describe("delivery actions", () => {
  it("uses the buyer revision and exact confirmed open membership", () => expect(confirmedDeliveries(snapshot, "seller")).toMatchObject({ revision: 7, items: [{ offerId: "one", qty: 2 }] }));
  it("chains revisions, stops on failure, and reports partial progress", async () => {
    const ops = deliveryOperations([...confirmedDeliveries(snapshot, "seller").items, { ...confirmedDeliveries(snapshot, "seller").items[0], offerId: "two" }], "seller", 7);
    const send = vi.fn().mockResolvedValueOnce({ revision: 8 }).mockRejectedValueOnce(new Error("offline"));
    const result = await runDeliveryOperations(ops, 7, send);
    expect(result).toMatchObject({ completed: 1, revision: 8, stopped: "failure" });
    expect(JSON.parse(send.mock.calls[1][0].body).expectedRevision).toBe(8);
    expect(result.uncertain?.body).toBe(send.mock.calls[1][0].body);
  });
  it("stops when the actor changes and guards duplicate submission", async () => {
    const operation = deliveryOperations(confirmedDeliveries(snapshot, "seller").items, "seller", 7);
    expect((await runDeliveryOperations(operation, 7, async () => ({ revision: 8 }), () => false)).stopped).toBe("actor");
    const guard = submissionGuard(); expect(guard.enter()).toBe(true); expect(guard.enter()).toBe(false); guard.leave(); expect(guard.enter()).toBe(true);
  });
  it("permits an uncertain request to be retried with its byte-identical body", async () => {
    const operation = deliveryOperations(confirmedDeliveries(snapshot, "seller").items, "seller", 7)[0];
    const bodies: string[] = [];
    const send = async (candidate: typeof operation) => { bodies.push(candidate.body); if (bodies.length === 1) throw new Error("lost response"); return { revision: 8 }; };
    const failed = await runDeliveryOperations([operation], 7, send);
    await send(failed.uncertain!);
    expect(bodies[1]).toBe(bodies[0]);
  });
});
