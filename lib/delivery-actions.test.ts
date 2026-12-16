import { describe, expect, it, vi } from "vitest";
import {
  confirmedDeliveries,
  deliveryOperations,
  describeDeliveryOutcome,
  describeUncertainRetryError,
  planPriceLoad,
  runDeliveryOperations,
  submissionGuard,
} from "./delivery-actions";
import type { List } from "./client-types";

const offer = (id: string, status: "open"|"withdrawn" = "open", offerer = "seller") => ({ id, wantId: "want", offerer: { id: offerer, name: "S", color: "red", revision: 0 }, qty: 2, finish: "foil" as const, status, editable: true, createdAt: "", updatedAt: "" });
const snapshot = { member: { id: "buyer", name: "B", color: "blue", revision: 7 }, wants: [{ id: "want", scryfallId: "card", cardName: "Card", imageUrl: "https://img/card.jpg", setCode: "set", collectorNo: "1", rarity: "rare", colors: [], typeLine: null, qty: 2, foilPref: "either", anyVersion: false, printings: [], targetPriceHkd: null, offers: [offer("one"), offer("other", "open", "other"), offer("gone", "withdrawn")], coveredQty: 0, remainingQty: 2 }], unresolvedImports: [], total: { remainingCopies: 2, openOffers: 2 } } as List;
describe("delivery actions", () => {
  it("uses the buyer revision, exact confirmed open membership, and preserves imageUrl", () =>
    expect(confirmedDeliveries(snapshot, "seller")).toMatchObject({
      revision: 7,
      items: [{ offerId: "one", qty: 2, imageUrl: "https://img/card.jpg" }],
    }));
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

  it("reports explicit partial outcome when stopped by an actor switch", () => {
    const summary = describeDeliveryOutcome(
      { completed: 1, revision: 8, stopped: "actor" },
      { buyer: { id: "buyer", name: "Bob" }, items: [{ qty: 2 }, { qty: 1 }, { qty: 1 }] },
    );
    expect(summary.result.error).toBe(true);
    expect(summary.result.text).toContain("Completed 1 of 3 offers");
    expect(summary.uncertain).toBeUndefined();
    expect(summary.shouldInvalidate).toBe(true);

    const zeroSummary = describeDeliveryOutcome(
      { completed: 0, revision: 7, stopped: "actor" },
      { buyer: { id: "buyer", name: "Bob" }, items: [{ qty: 2 }] },
    );
    expect(zeroSummary.result.error).toBe(true);
    expect(zeroSummary.result.text).toContain("Completed 0 of 1 offers");
    expect(zeroSummary.shouldInvalidate).toBe(false);
  });

  it("clears uncertain state on definite 4xx retry errors and preserves it only on 5xx/network errors", () => {
    const conflict = describeUncertainRetryError(409);
    expect(conflict.keepUncertain).toBe(false);
    expect(conflict.result.error).toBe(true);

    const notFound = describeUncertainRetryError(404);
    expect(notFound.keepUncertain).toBe(false);

    const serverError = describeUncertainRetryError(503);
    expect(serverError.keepUncertain).toBe(true);

    const networkError = describeUncertainRetryError(null);
    expect(networkError.keepUncertain).toBe(true);
  });

  it("resets priceState to idle when deliveries become empty", () => {
    const cache = new Map([
      ["card-1", { price: { usd: "1.00", usdFoil: "2.00" }, expires: 5000 }],
    ]);
    const emptyPlan = planPriceLoad([], cache, 1000);
    expect(emptyPlan).toEqual({
      ids: [],
      cachedPrices: {},
      missing: [],
      nextState: "idle",
    });

    const missingPlan = planPriceLoad([{ scryfallId: "card-2" }], cache, 1000);
    expect(missingPlan.missing).toEqual(["card-2"]);
    expect(missingPlan.nextState).toBe("loading");

    const cachedPlan = planPriceLoad([{ scryfallId: "card-1" }], cache, 1000);
    expect(cachedPlan.missing).toEqual([]);
    expect(cachedPlan.nextState).toBe("idle");
    expect(cachedPlan.cachedPrices["card-1"]).toEqual({ usd: "1.00", usdFoil: "2.00" });
  });
});
