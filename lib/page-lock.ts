// Re-entrant page lock shared by stacked dialogs.
//
// Each Dialog used to snapshot body overflow + sibling inert state at mount
// and restore it at unmount. With two stacked dialogs (want sheet -> Mark
// trade done) that corrupts state: React runs effect cleanups parent-first,
// so when both close in one commit the parent restores overflow "" and the
// child then restores its own captured value "hidden" — the page stays
// scroll-locked and inert forever.
//
// Instead: the first lock snapshots the page, the last unlock restores it,
// regardless of unmount order.

type BodyChild = { inert: boolean; isConnected: boolean };

export type LockableDocument = {
  body: {
    style: { overflow: string };
    children: Iterable<unknown>;
  };
};

let depth = 0;
let savedOverflow = "";
const savedInert = new Map<BodyChild, boolean>();

function isBodyChild(el: unknown): el is BodyChild {
  return typeof el === "object" && el !== null && "inert" in el;
}

export function lockPage(doc: LockableDocument, backdrop: unknown) {
  if (depth === 0) {
    savedOverflow = doc.body.style.overflow;
    doc.body.style.overflow = "hidden";
    savedInert.clear();
    for (const el of doc.body.children) {
      if (isBodyChild(el) && el !== backdrop) {
        savedInert.set(el, el.inert);
        el.inert = true;
      }
    }
  }
  depth++;
}

export function unlockPage(doc: LockableDocument) {
  depth = Math.max(0, depth - 1);
  if (depth > 0) return;
  doc.body.style.overflow = savedOverflow;
  for (const [el, inert] of savedInert) {
    if (el.isConnected) el.inert = inert;
  }
  savedInert.clear();
}

// Test-only: clear module state between tests.
export function resetPageLock() {
  depth = 0;
  savedOverflow = "";
  savedInert.clear();
}
