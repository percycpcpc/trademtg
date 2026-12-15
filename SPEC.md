# TradeMTG — Product Spec (K3, owner-approved decisions 2026-10-21)

Internal group MTG card-trading webapp. ~10 members, ~20–30 cards per wantlist. Ease of use over everything; no auth, no security concerns, no moderation.

## Owner decisions (LOCKED)

1. **Per-person wantlists.** Every member has ONE wantlist of `card + qty needed`. Any member can put offers on cards in anyone's list. (Not one shared group list.)
2. **Multiple offers per card, no locking.** An offer = `offerer + qty offered + unit price`. The list owner picks at most one offer per card and marks it **accepted**; remaining offers on that card dim (stay visible, read-only). Offerers can edit/withdraw their own open offers.
3. **Pricing in HKD.** Offerer enters price per copy in HKD. Show a **reference price** next to the offer form sourced from Scryfall (`prices.usd`, TCGplayer market) as a USD hint — no direct TCGplayer API integration. List footer shows `Total if all accepted: HK$X` (sum over accepted offers, else sum over cheapest open offer per unfilled card). Buyers may set an optional per-want **target price** (max HKD they will pay); offerers see it in the offer form (`Buyer expects ≤ HK$X`); offers above target are allowed but flagged, never blocked.
4. **Card entry: paste-a-list import + autocomplete.** Import accepts real decklist exports (Moxfield/Archidekt): `4x Card Name (set) 123 [Type] *F*` — `N`/`Nx`/`NX` qty prefixes, case-insensitive set code, trailing collector number, `[Type]` tags, foil flags stripped. A line with no qty prefix defaults to qty 1 (owner decision). Wants carry a **foil preference** (`foil` / `non-foil` / `either`, default `either`, edited manually per card — never inferred from import `*F*` flags). Offers carry the actual copy's finish (default `non-foil`); a finish that mismatches the buyer's preference shows a warning icon (either accepts all). Merge quantities on re-import. Unknown names accepted AND visibly reported. **Never store an unmatched line's raw text as the card name** (league-app lesson: invisible rows + double-count on re-import). Plus a Scryfall autocomplete "add card" box for one-offs.
5. **No auth.** Pick-your-name dropdown + free-add new member (league-app pattern). Statuses: `offered → accepted` (accepted set by list owner only). No paid/delivered tracking. Anyone can delete anything (group trust), with inline confirms.
6. **Stack: Next.js 15 App Router + Prisma 6 (`^6.6`, never v8 rc) + Postgres. Deploy on Railway**, custom domain `trademtg.crimsondesign.pro` (Cloudflare DNS). Migrations at container start. `output: "standalone"`.

## The mockup (`refs/mockup.png`) — owner-drawn reference

22 cards, 6-column grid on white canvas. Seventeen cards carry a **large name sticker centered on the artwork** — the offerer's name in a strong color with a thick white rounded outline ("KK" red, "Osmond" dark burgundy, "Guluball" royal blue). Five cards have no sticker = nobody offering. **No other chrome** — the concept is: image grid, name-on-card = who can offer it.

Interpretation for per-person lists: each member's wantlist page IS this gallery — card images in a dense grid; offerers' names appear as stickers on the cards; no sticker = no offers yet. Sticker style: bold colored text, white rounded halo, per-member consistent color (auto-assigned from a palette).

## Gallery UX contract (locked, from Percy's established webapp conventions)

- Dark theme, mythicspoiler-inspired dense grid, ~240px cards, responsive (2 cols mobile → 6 desktop), `loading="lazy"`, dark placeholder tile showing card name on image error.
- Card images: Scryfall `image_uris.normal` (small is fine for grid), hotlink OK. Store `scryfallId` per want; resolve names via Scryfall at import time.
- **Click a card = act, never navigate.** Owner clicking own want → manage (edit qty, remove, view/accept offers). Other member clicking → offer form (qty + HKD price + reference price shown).
- Rarity gem per card (mythic orange / rare gold / uncommon silver / common dark), color-grouped sections (White → Blue → Black → Red → Green → Multi → Colorless), rarity sort within group.
- Every edit autosaves (debounced PUT + Saving…/Saved indicator). No native `alert`/`confirm`/`prompt` anywhere — inline confirms/modals.
- Export any member's list as `<qty> <name> (SET)` lines. The Export .txt button is visible to everyone (not limited to the list owner); Import list / Add one card / Fix matches remain owner-only.

## Data model (sketch — astra refines)

- `Member(id, name @unique, color, createdAt)`
- `Want(id, memberId, scryfallId, cardName, imageUrl, rarity, colors, qty, createdAt)` — `@@unique([memberId, scryfallId])`; `cardName` denormalized for display/sort; want rows never keyed by free-text name.
- `Offer(id, wantId, offererId, qty, unitPriceHkd, status: open|accepted|withdrawn, createdAt, updatedAt)` — at most one `accepted` per `wantId` (enforce in transaction).
- Reference prices: fetched client-side from Scryfall API (`/cards/:id`) at view time, cached briefly; not stored.

## API shape (sketch — astra refines)

- `GET /api/members`, `POST /api/members {name}`
- `GET /api/members/:id` → member + wants (with offers embedded) 
- `PUT /api/members/:id/wants` — absolute-set import merge (idempotent repair: PUT correct scryfallId with absolute qty; qty 0 deletes)
- `POST /api/wants/:wantId/offers {offererId, qty, unitPriceHkd}`, `PATCH /api/offers/:id` (edit/withdraw), `POST /api/offers/:id/accept` (list owner only; transaction unaccepts siblings)

## Open items for the plan (original build — resolved)

(The eight open items from the 2026-10-21 plan pass were resolved during the build; see git history.)

## Feature: Finished trades + borrowed ledger (owner-approved 2026-10-26, all 8 decisions LOCKED)

Extends the trading app with trade completion, trade history, and card borrowing. Ease-of-first-use and the existing UX contract still apply (dark theme, inline confirms, no native dialogs, no auth).

### Owner decisions (LOCKED)

1. **Borrowed = both kinds.** (a) A standalone **lending ledger** — anyone logs "member A borrowed card X × N from member B", fully independent of wants/offers. (b) **Unpaid finished trades** automatically surface as debts in the borrowed view.
2. **Finish = manual "mark done".** Either party clicks done on an accepted offer; it moves to the finished-trades list, which is **read-only history** (no delete, no edit of terms).
3. **Auto-deduct on finish.** Want qty decreases by the traded qty; the want deletes at 0. Deduct `min(qty, want.qty)` to survive manual qty edits between accept and done. Re-import can re-add the card later (absolute-set merge unchanged).
4. **Mark-done flow asks "Paid now / Pay later".** Pay-later auto-creates a debt entry: buyer owes seller `qty × unitPriceHkd` HKD. Paid-now records no debt.
5. **Lending ledger entry uses the Scryfall autocomplete**, identical to wants — store `scryfallId` + denormalized cardName/imageUrl, **never free-text names**.
6. **Returns are a toggle**: outstanding ↔ returned; returned rows stay, dimmed, in history (league match-record pattern).
7. **UI: tabs on the member page** — **Wantlist / Trades / Borrowed** — default Wantlist; the existing gallery is untouched.
8. **Borrowed tab has two sections**: "Borrowed by me" (ledger rows where I'm borrower + my unpaid trade debts) and "Lent out" (ledger rows where I'm lender + done trades where I'm seller and unpaid). Outstanding first, returned dimmed below.

### Tab contents

- **Trades** (finished trades where this member is buyer or seller, newest first): card thumb, name, qty, unit price, total HKD, counterparty (name in member color), finished date, and a `Paid` badge or an `Owes HK$X` / `Owed HK$X` marker. From here either party can toggle a done trade paid↔unpaid (covers both misclick repair and "paid later").
- **Borrowed**: two sections per decision 8. Ledger rows show card, qty, counterparty, date, outstanding/returned state with the toggle.

### Data model (sketch — astra refines)

- `Offer.status` enum gains `done`. On mark-done the offer transitions `accepted → done` (gallery sibling-freeze semantics already treat non-open offers as frozen, so no gallery change needed).
- **Snapshot table required**: finished trades are history and must survive want deletion (decision 3 deletes wants at 0, and `Want→Offer onDelete: Cascade` would erase the record). `Trade(id, offerId? @unique, buyerId, sellerId, scryfallId, cardName, imageUrl, setCode, qty, unitPriceHkd, paidAt DateTime?, finishedAt DateTime @default(now()))` — debt = `paidAt IS NULL`.
- `Borrow(id, scryfallId, cardName, imageUrl?, qty, borrowerId, lenderId, status: outstanding|returned, createdAt, returnedAt?)`. No delete — toggle-only, per decision 6.

### API shape (sketch — astra refines)

- `POST /api/offers/:id/done {paid: boolean}` — either party. Transaction: require `status=accepted` → set `done`, snapshot the Trade row, deduct want qty (delete want at ≤0).
- `PATCH /api/offers/:id/paid {paid: boolean}` — toggle settlement on a `done` offer; sets/clears `Trade.paidAt`.
- `POST /api/borrows {borrowerId, lenderId, scryfallId, qty}` — anyone (no-auth trust model).
- `PATCH /api/borrows/:id {status}` — toggle outstanding/returned.
- Member payload: either extend `GET /api/members/:id` with trades+borrows or add `/api/members/:id/trades` + `/api/members/:id/borrows` — prefer separate endpoints to keep the list payload lean (astra decides).

### Amendments (owner-approved 2026-10-26, second round)

9. **Returned borrows disappear from display.** Both sections render outstanding rows only; the return action removes the row from view immediately (row stays `returned` in DB; API toggle unchanged, but the UI has no un-toggle).
10. **Borrow list import.** The Borrowed tab gets an Import affordance feeding "Borrowed by me" only: dialog = lender picker + paste-a-list textarea, reusing the wantlist decklist parser (`N`/`Nx` prefixes, set codes, `[Type]` tags, foil flags stripped, bare line = qty 1). One lender per import; borrower = page member; all resolved lines append as `outstanding` Borrow rows (duplicates allowed — multiple outstanding loans of the same card stay legal). Unknown/unresolvable lines are listed in the result dialog and skipped — no repair queue.

### Open items for the plan

- **Undo mark-done**: misclick recovery. Recommend: a `Revert` action on the trades tab (inline confirm) that reopens the offer (`done → accepted`) and restores want qty by the traded amount, deleting the Trade row. Cheaper alternative: no undo, rely on re-import. Astra weighs in.
- **Tab deep-linking**: persist active tab in the URL (`?tab=trades`) so members can share links — recommend yes.
- Trades-tab pagination/cap (~20–30 cards per wantlist, group of ~10 → history grows slowly; likely no pagination needed — astra confirms).

### Feature: group-by filter, printing switcher, bulk skip, deliveries tab, no-accept lifecycle, any-version wants (owner decisions, all shipped 2026-11-10)

- Wantlist gallery has a **Group by** control (Color default / Set / Type), persisted in localStorage, visible to all viewers. Type grouping priority: Land, Battle, Planeswalker, Creature, Instant, Sorcery, Enchantment, Artifact, Other; `Want.typeLine` stored from Scryfall at create, backfilled idempotently at container start (`scripts/backfill-type-lines.mjs`; Dockerfile MUST copy `scripts/` into the runner image).
- Owner can **change a want's printing** via `GET /api/cards/prints` search + `PUT /api/wants/:id/printing`; blocked while the want has an open offer being finished (previously: accepted offer) or when the target printing already exists on the list.
- **Bulk skip**: `DELETE /api/members/:id/import-lines` ignores all unresolved import lines at once (owner only).
- Member page has a **Deliveries** tab (`?tab=deliveries`): open offers where the member is offerer (awaiting exchange), grouped by buyer with subtotals, plus done-unpaid trades as collect-amount rows.
- **The `accepted` offer state was removed** (owner: "open offer = deal"). Lifecycle is `open → done` (or `withdrawn`); either trade party marks done. Enum recreated in an isolated migration; re-offer partial index `WHERE status <> 'done'` preserved. `Want.acceptedOfferId` was never a real column (computed DTO field) — removed from the DTO.
- **Any-version wants** (owner: card face shows "ANY VERSION", printings marked under the card): `Want.anyVersion` toggle (owner-only, revision-keyed) + `WantPrinting` list (max 12) managed by the owner, rendered as tile ribbon + `printingCaption` caption (`any · MH2, CLB +2`) and a read-only thumbnail grid in the sheet. The list is **informational only** — offers/trades/deliveries record no printing. Export omits the set code for any-version wants.
- **Pricing removed entirely** (owner: offers are card exchanges, not sales): offers are qty+finish only; `Offer.unitPriceHkd`, `Trade.unitPriceHkd`, `Trade.paidAt` dropped; paid/pay-later, HK$ totals/subtotals/debts, reference-price hint all removed; want `targetPriceHkd` stays as owner note. New wants default `anyVersion: true`.
- **Tap-to-offer**: on another member's wantlist a tile tap toggles the actor's offer (create full qty, finish follows want foil pref ↔ withdraw); a tile "Details" button opens the sheet; own-list/signed-out taps open the sheet as before.

### Feature: delivery USD estimates and per-buyer completion (owner-approved 2026-12-06)

- The Deliveries tab shows view-time Scryfall USD references for each want's reference printing: unit and offered-quantity line totals, plus per-buyer estimates. These are not agreed prices, stored prices, settlement, payment, or debt. `targetPriceHkd` remains an optional want-level owner note and offers/trades still store no prices.
- Finish-aware lookup uses `usd_foil` for foil and `usd` for non-foil. When only the opposite finish is available it is visibly marked as a foil or non-foil reference. Any-version wants warn that the delivered printing may differ. Missing lines stay missing; partial totals name unpriced lines/copies, and an entirely missing group never displays a zero-dollar total. A genuine `0.00` remains a valid estimate.
- The browser uses the application price proxy, which batches up to 75 Scryfall collection identifiers and caches results for five minutes on both server and client. Loading and upstream-unavailable states remain distinct and retryable.
- An offerer may mark one buyer group Delivered after reviewing a fresh buyer-list snapshot. Confirmed open offers are completed sequentially through the existing single-offer endpoint, chaining buyer revisions and stopping at the first conflict or failure. Successful offers remain finished, partial outcomes are explicit, uncertain requests reuse their idempotency body, and affected Trades/Deliveries caches refresh.
- Completion keeps existing settlement semantics: each successful offer creates one durable Trade snapshot, records the offered quantity, deducts up to the remaining wanted quantity, and may delete an exhausted want (and cascading offers). It adds no payment state.
- This section supersedes the older Deliveries-tab subtotal/debt wording and the old client-direct Scryfall reference-price sketch; USD estimates exist only in Deliveries and only at view time.

### Feature: text-first All printings list and Export .txt filters/sort/copy (2026-12-16)

- **Text-first All printings in the card sheet**: `AllPrintings` now renders for every want below `AcceptablePrintings` as a scrollable text list (`SET · #collectorNo`, set name, release year, rarity, finishes, plus `★ Preferred` / `Current` badges) with a client-side set/collector filter and zero card images loaded until a printing is clicked. Selecting a row opens a single-card preview panel (with `Hide preview` and owner quick-actions to add/remove acceptable printings). `GET /api/cards/prints` returns `setName`, follows Scryfall `next_page` pagination up to 3 pages (~525 printings), and maps an initial Scryfall 404 to `{ prints: [] }` (200).
- **Export wantlist dialog & filtered/sorted API**: `Export .txt` opens an `Export wantlist` dialog with Include filters (`Full list`, `No offers yet`, `Offered by…`), Sort order (`List order`, `Name (A–Z)`, `Set`, `Type`, `Color & rarity`), live card count, scrollable text preview, `Copy list` clipboard action, and `Download .txt` link. `GET /api/members/:id/export` supports optional `filter`, `offerer`, and `sort` query parameters (for both text and `?format=json`), keeping default unfiltered exports byte-for-byte backwards-compatible while returning clean card-only lines when filtered.
