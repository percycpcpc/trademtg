import { beforeEach, describe, expect, it } from "vitest";
import { lockPage, resetPageLock, unlockPage } from "./page-lock";

type FakeEl = { inert: boolean; isConnected: boolean; name: string };

function fakeDoc(children: FakeEl[] = []) {
  const app: FakeEl = { inert: false, isConnected: true, name: "app" };
  const doc = {
    body: {
      style: { overflow: "" },
      children: [app, ...children] as unknown[],
    },
  };
  return { doc, app };
}

beforeEach(resetPageLock);

describe("page lock", () => {
  it("locks and restores for a single dialog", () => {
    const backdrop: FakeEl = { inert: false, isConnected: true, name: "backdrop" };
    const { doc, app } = fakeDoc([backdrop]);
    lockPage(doc, backdrop);
    expect(doc.body.style.overflow).toBe("hidden");
    expect(app.inert).toBe(true);
    expect(backdrop.inert).toBe(false);
    unlockPage(doc);
    expect(doc.body.style.overflow).toBe("");
    expect(app.inert).toBe(false);
  });

  // Regression: stacked dialogs (want sheet -> Mark trade done) used to leave
  // the page scroll-locked and inert because each dialog restored its own
  // mount-time snapshot and React runs cleanups parent-first.
  it("stays locked until the last stacked dialog closes, even when the parent unmounts first", () => {
    const outer: FakeEl = { inert: false, isConnected: true, name: "outer" };
    const { doc, app } = fakeDoc([outer]);
    lockPage(doc, outer); // want sheet opens
    const inner: FakeEl = { inert: false, isConnected: true, name: "inner" };
    doc.body.children.push(inner);
    lockPage(doc, inner); // mark-done dialog opens on top

    unlockPage(doc); // parent sheet cleanup runs first
    expect(doc.body.style.overflow).toBe("hidden");
    expect(app.inert).toBe(true);

    unlockPage(doc); // child dialog cleanup runs last
    expect(doc.body.style.overflow).toBe("");
    expect(app.inert).toBe(false);
  });

  it("stays locked until the last stacked dialog closes, child-first order", () => {
    const outer: FakeEl = { inert: false, isConnected: true, name: "outer" };
    const { doc, app } = fakeDoc([outer]);
    lockPage(doc, outer);
    const inner: FakeEl = { inert: false, isConnected: true, name: "inner" };
    doc.body.children.push(inner);
    lockPage(doc, inner);

    unlockPage(doc); // inner closes first (user cancels mark-done)
    expect(doc.body.style.overflow).toBe("hidden");
    expect(app.inert).toBe(true);

    unlockPage(doc);
    expect(doc.body.style.overflow).toBe("");
    expect(app.inert).toBe(false);
  });

  it("restores a pre-existing overflow value", () => {
    const { doc } = fakeDoc();
    doc.body.style.overflow = "clip";
    lockPage(doc, null);
    unlockPage(doc);
    expect(doc.body.style.overflow).toBe("clip");
  });

  it("skips children removed before the final unlock", () => {
    const { doc, app } = fakeDoc();
    lockPage(doc, null);
    app.isConnected = false;
    expect(() => unlockPage(doc)).not.toThrow();
  });

  it("tolerates an extra unlock without going negative", () => {
    const { doc, app } = fakeDoc();
    unlockPage(doc);
    lockPage(doc, null);
    expect(doc.body.style.overflow).toBe("hidden");
    unlockPage(doc);
    expect(doc.body.style.overflow).toBe("");
    expect(app.inert).toBe(false);
  });
});
