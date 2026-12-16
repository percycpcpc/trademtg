export const ERROR_CODES = [
  "INVALID_JSON",
  "INVALID_REQUEST",
  "INVALID_ID",
  "INVALID_NAME",
  "INVALID_QUANTITY",
  "INVALID_LINE",
  "INVALID_IMPORT_MODE",
  "INVALID_IMPORT_COMMIT",
  "INVALID_ITEMS",
  "INVALID_PRICE",
  "INVALID_FOIL_PREFERENCE",
  "INVALID_FINISH",
  "INVALID_TARGET_PRICE",
  "INVALID_CURSOR",
  "INVALID_BORROW",
  "INVALID_PRINTING",
  "INVALID_STATUS",
  "INVALID_EXPORT_FILTER",
  "INVALID_EXPORT_SORT",
  "ACTOR_REQUIRED",
  "OWNER_REQUIRED",
  "OFFERER_REQUIRED",
  "TRADE_PARTY_REQUIRED",
  "SELF_OFFER_NOT_ALLOWED",
  "MEMBER_NOT_FOUND",
  "WANT_NOT_FOUND",
  "OFFER_NOT_FOUND",
  "OFFER_NOT_OPEN",
  "OFFER_ALREADY_FINISHED",
  "LINE_NOT_FOUND",
  "PRINTING_NOT_FOUND",
  "IMPORT_NOT_FOUND",
  "CARD_NOT_FOUND",
  "CARD_LOOKUP_UNAVAILABLE",
  "REVISION_CONFLICT",
  "RETRY_CONFLICT",
  "IDEMPOTENCY_KEY_REUSED",
  "IMPORT_DUPLICATE",
  "IMPORT_LINES_CHANGED",
  "IMPORT_LINE_CONSUMED",
  "IMPORT_TARGET_CHANGED",
  "UNRESOLVED_LINES",
  "OFFER_EXISTS",
  "OFFER_QTY_EXCEEDS_WANT",
  "OFFER_QTY_CONFLICT",
  "DUPLICATE_PRINTING",
  "TOO_MANY_PRINTINGS",
  "NAME_EXISTS",
  "MEMBER_HISTORY_EXISTS",
  "QTY_OUT_OF_RANGE",
  "NOT_FOUND",
  "INTERNAL_ERROR",
] as const;

export const LLMS_TXT = `# TradeMTG
> Shared Magic: The Gathering wantlist, offer, trade, and borrow tracker for playgroups. Base URL: https://trademtg.crimsondesign.pro

## Docs
- OpenAPI 3.1 spec: /openapi.json
- Health check: GET /api/health -> {"status":"ok"}

## Write protocol & errors
- No accounts or API keys: writes pass actorMemberId (member UUID), requestId (fresh UUIDv4 per logical write), and expectedRevision (current member.revision).
- Errors return 4xx/5xx JSON {"code","message","details"?} (also mirrored under "error"). Branch on "code", never on message text.
- On 409 REVISION_CONFLICT, read details.revision (or GET /api/members/{id}?compact=1), update expectedRevision, and retry with the SAME requestId.
- Retries with the same requestId and identical logical payload replay the stored result without double-applying (key order, expectedRevision, and UI flags are ignored in the hash). Reusing a requestId with a different payload returns 409 IDEMPOTENCY_KEY_REUSED.

## 3-call wantlist sync recipe (4 requests including member lookup)
1. Find member ID by name: GET /api/members -> {"members":[{"id","name","color","revision"}]}
2. Dry-run a pasted decklist (no writes): POST /api/members/{id}/imports?dryRun=1
   Body: {"actorMemberId":"<id>","requestId":"<uuid>","text":"1 Orcish Bowmasters\\n1 Haunted Ridge","mode":"replace","ignoreBasics":true}
   Returns {"dryRun":true,"revision","mode","matched":[{"lineNo","rawText","qty","op","scryfallId","cardName"}],"unmatched":[{"lineNo","rawText","reason","code"}],"preview":{"added","removed","changed","keptWithOpenOffers"}}
3. Commit in one call when unmatched is empty: POST /api/members/{id}/imports
   Body: {"actorMemberId":"<id>","requestId":"<uuid>","expectedRevision":<revision>,"text":"...","mode":"replace","ignoreBasics":true,"commit": true}
   Returns {"mode","batchId","revision","added":[{"scryfallId","cardName","qty"}],"removed":[...],"changed":[{"scryfallId","cardName","previousQty","qty"}],"unresolved":[],"keptWithOpenOffers":[...]}
   If any line is unmatched, returns 422 UNRESOLVED_LINES with details.unmatched and writes nothing.
4. Read back as text with unresolved lines preserved: GET /api/members/{id}/export (text/plain; optional filter=all|unoffered|offerer&offerer=<uuid>&sort=default|name|set|type|color)
   JSON variant: GET /api/members/{id}/export?format=json | Compact list read: GET /api/members/{id}?compact=1 -> {"member":{"id","name","revision"},"wants":[{"name","qty","scryfallId"}]}

## Import modes & parsing
- mode=add (default): adds pasted quantities. mode=replace: pasted list becomes the wantlist; omitted wants are removed unless they have open offers (kept and reported in keptWithOpenOffers). mode=diff: "+2 Card" / "-1 Card" deltas (plain "3 Card" = +3).
- Parser accepts "4x Name", "(SET) collector" suffixes, *F* foil markers, [tags], headings, # and // comments, double-faced front faces ("Delver of Secrets"), and split cards. ignoreBasics=true skips basic lands (including Snow-Covered).
- Omit commit:true to stage a batch (returns batchId, baseRevision, lines, proposedItems), then commit via PUT /api/members/{id}/wants?compact=1 with {"items":[{"scryfallId","qty"}],"importBatchId","resolveLineIds"}.
`;

const uuid = { type: "string", format: "uuid" } as const;
const idParam = (name: string, desc: string) => ({
  name,
  in: "path",
  required: true,
  schema: uuid,
  description: desc,
});
const mutationProps = {
  actorMemberId: { ...uuid, description: "Member performing the action (must own the list for list writes)." },
  requestId: { ...uuid, description: "Idempotency key (UUIDv4). Retries with the same requestId replay the stored result." },
  expectedRevision: { type: "integer", minimum: 0, description: "Current member.revision; mismatch returns 409 REVISION_CONFLICT." },
};
const errorResponse = (desc: string) => ({
  description: desc,
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
});
const jsonResponse = (desc: string, schema?: object) => ({
  description: desc,
  content: { "application/json": { schema: schema ?? { type: "object" } } },
});
const compactWrite = {
  description:
    "Compact write result. added/removed/changed describe the net wantlist diff; unresolved lists up to 50 still-unresolved import lines.",
  type: "object",
  required: ["revision", "added", "removed", "changed", "unresolved"],
  properties: {
    revision: { type: "integer" },
    added: { type: "array", items: { $ref: "#/components/schemas/CardQty" } },
    removed: { type: "array", items: { $ref: "#/components/schemas/CardQty" } },
    changed: { type: "array", items: { $ref: "#/components/schemas/CardQtyDelta" } },
    unresolved: {
      type: "array",
      items: {
        type: "object",
        properties: { line: { type: "string" }, reason: { type: "string" } },
      },
    },
    batchId: uuid,
    keptWithOpenOffers: {
      type: "array",
      items: {
        allOf: [
          { $ref: "#/components/schemas/CardQty" },
          { type: "object", properties: { openOffers: { type: "integer" } } },
        ],
      },
    },
  },
};
const mutationBody = (extraProps: Record<string, object> = {}, extraRequired: string[] = []) => ({
  required: true,
  content: {
    "application/json": {
      schema: {
        type: "object",
        required: ["actorMemberId", "requestId", "expectedRevision", ...extraRequired],
        properties: { ...mutationProps, ...extraProps },
      },
    },
  },
});
const importTextProps = {
  text: { type: "string", description: "Newline-delimited decklist (Moxfield, Archidekt, or plain text)." },
  mode: { type: "string", enum: ["add", "replace", "diff"], default: "add" },
  ignoreBasics: { type: "boolean", default: false, description: "Skip basic lands (Plains, Island, Swamp, Mountain, Forest, Wastes, Snow-Covered variants)." },
};
const importWriteResponses = {
  "200": jsonResponse("Replayed idempotent commit or staged import report"),
  "201": jsonResponse("Committed sync (compact) or staged import report", { $ref: "#/components/schemas/CompactWriteResult" }),
  "400": errorResponse("Invalid JSON, requestId, or missing fields"),
  "401": errorResponse("Missing or invalid actorMemberId"),
  "403": errorResponse("Only the list owner can import or commit"),
  "404": errorResponse("Member not found"),
  "409": errorResponse("REVISION_CONFLICT, IDEMPOTENCY_KEY_REUSED, duplicate import warning, or offer quantity conflict"),
  "422": errorResponse("UNRESOLVED_LINES when commit:true has unmatched lines (details.unmatched)"),
};

export function buildOpenApiSpec() {
  return {
    openapi: "3.1.0",
    info: {
      title: "TradeMTG API",
      version: "1.1.0",
      description:
        "Shared MTG wantlist, offer, trade, and borrow tracker.\n\n" +
        "**Write protocol:** every mutation requires `actorMemberId`, `requestId` (UUIDv4 idempotency key), and `expectedRevision`. " +
        "On `409 REVISION_CONFLICT`, refresh `expectedRevision` from `details.revision` and retry with the **same** `requestId`. " +
        "Canonical idempotency hashes ignore JSON key order, `expectedRevision`, and UI-only flags (`compact`, `importAgain`, `dryRun`). " +
        "Errors always return `{code, message, details?}` (mirrored under `error` for legacy browser clients).",
    },
    servers: [{ url: "/", description: "Current host" }],
    tags: [
      { name: "Members & Wantlists" },
      { name: "Agent Imports" },
      { name: "Offers" },
      { name: "Trades, Deliveries & Borrows" },
      { name: "Cards" },
    ],
    paths: {
      "/api/health": {
        get: {
          summary: "Health check",
          responses: { "200": jsonResponse("Service and database healthy", { type: "object", properties: { status: { type: "string", example: "ok" } } }) },
        },
      },
      "/api/members": {
        get: {
          tags: ["Members & Wantlists"],
          summary: "List all members",
          responses: {
            "200": jsonResponse("All members sorted by name", {
              type: "object",
              properties: {
                members: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: { id: uuid, name: { type: "string" }, color: { type: "string" }, revision: { type: "integer" } },
                  },
                },
              },
            }),
          },
        },
        post: {
          tags: ["Members & Wantlists"],
          summary: "Create a member",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["name"], properties: { name: { type: "string", minLength: 1, maxLength: 40 } } } } },
          },
          responses: {
            "201": jsonResponse("Member created"),
            "409": errorResponse("NAME_EXISTS"),
            "422": errorResponse("INVALID_NAME"),
          },
        },
      },
      "/api/members/{id}": {
        parameters: [idParam("id", "Member UUID")],
        get: {
          tags: ["Members & Wantlists"],
          summary: "Get a member's full wantlist, or compact rows with ?compact=1",
          parameters: [
            { name: "actorMemberId", in: "query", schema: uuid, description: "Marks offers editable by this member" },
            { name: "compact", in: "query", schema: { type: "string", enum: ["1"] }, description: "Return only {member:{id,name,revision}, wants:[{name,qty,scryfallId}]}" },
          ],
          responses: {
            "200": jsonResponse("Full snapshot or compact wantlist"),
            "400": errorResponse("INVALID_ID"),
            "404": errorResponse("MEMBER_NOT_FOUND"),
          },
        },
        delete: {
          tags: ["Members & Wantlists"],
          summary: "Delete a member",
          requestBody: mutationBody(),
          responses: { "200": jsonResponse("Deleted member and affected member IDs"), "404": errorResponse("MEMBER_NOT_FOUND"), "409": errorResponse("REVISION_CONFLICT or MEMBER_HISTORY_EXISTS") },
        },
      },
      "/api/members/{id}/export": {
        parameters: [idParam("id", "Member UUID")],
        get: {
          tags: ["Agent Imports", "Members & Wantlists"],
          summary: "Export wantlist as plain text (with # unresolved: comments for full list) or JSON, with optional offer filtering and sorting",
          parameters: [
            { name: "format", in: "query", schema: { type: "string", enum: ["json"] }, description: "Return {member, wants:[{name,qty,scryfallId}], unresolved:[{lineNo,line,reason}]}" },
            { name: "filter", in: "query", schema: { type: "string", enum: ["all", "unoffered", "offerer"], default: "all" }, description: "Filter exported wants: full list, unoffered (no open offers), or open offers by one member" },
            { name: "offerer", in: "query", schema: uuid, description: "Required member UUID when filter=offerer" },
            { name: "sort", in: "query", schema: { type: "string", enum: ["default", "name", "set", "type", "color"], default: "default" }, description: "Sort order for exported wants" },
          ],
          responses: {
            "200": {
              description: "Plain-text decklist (default) or JSON export",
              content: {
                "text/plain": { schema: { type: "string", example: "1 Orcish Bowmasters\\n# unresolved: 1 Mystery Card\\n" } },
                "application/json": { schema: { type: "object" } },
              },
            },
            "400": errorResponse("INVALID_ID, INVALID_EXPORT_FILTER, or INVALID_EXPORT_SORT"),
            "404": errorResponse("MEMBER_NOT_FOUND"),
          },
        },
      },
      "/api/members/{id}/imports": {
        parameters: [idParam("id", "Member UUID")],
        post: {
          tags: ["Agent Imports"],
          summary: "Dry-run, stage, or one-call commit a decklist import",
          description:
            "Use `?dryRun=1` to preview matched/unmatched lines and the change plan without writing. " +
            "Use `commit: true` with `expectedRevision` to validate and apply in a single request (returns 422 `UNRESOLVED_LINES` and writes nothing if any line is unmatched). " +
            "Omit both to stage a review batch for `PUT /api/members/{id}/wants`.",
          parameters: [
            { name: "dryRun", in: "query", schema: { type: "string", enum: ["1"] } },
            { name: "commit", in: "query", schema: { type: "string", enum: ["1"] } },
            { name: "mode", in: "query", schema: { type: "string", enum: ["add", "replace", "diff"] } },
            { name: "ignoreBasics", in: "query", schema: { type: "string", enum: ["1"] } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["actorMemberId", "requestId", "text"],
                  properties: {
                    ...mutationProps,
                    ...importTextProps,
                    dryRun: { type: "boolean", default: false },
                    commit: { type: "boolean", default: false },
                    importAgain: { type: "boolean", default: false, description: "Bypass duplicate-text warning when staging" },
                  },
                },
              },
            },
          },
          responses: importWriteResponses,
        },
      },
      "/api/members/{id}/imports/{batchId}": {
        parameters: [idParam("id", "Member UUID"), idParam("batchId", "Import batch UUID")],
        get: {
          tags: ["Agent Imports"],
          summary: "Get a staged import batch report",
          responses: { "200": jsonResponse("Import report with lines and proposedItems"), "404": errorResponse("IMPORT_NOT_FOUND") },
        },
      },
      "/api/members/{id}/wants": {
        parameters: [idParam("id", "Member UUID")],
        put: {
          tags: ["Members & Wantlists", "Agent Imports"],
          summary: "Apply want changes or commit a staged import batch",
          parameters: [{ name: "compact", in: "query", schema: { type: "string", enum: ["1"] }, description: "Return compact write diff instead of full list snapshot" }],
          requestBody: mutationBody(
            {
              compact: { type: "boolean", default: false },
              items: {
                type: "array",
                items: {
                  type: "object",
                  required: ["scryfallId", "qty"],
                  properties: {
                    scryfallId: uuid,
                    qty: { type: "integer", minimum: 0, maximum: 9999 },
                    foilPref: { type: "string", enum: ["foil", "non-foil", "either"] },
                    targetPriceHkd: { type: ["string", "null"], pattern: "^\\d+(?:\\.\\d{1,2})?$" },
                  },
                },
              },
              importBatchId: uuid,
              resolveLineIds: { type: "array", items: uuid },
            },
            ["items"],
          ),
          responses: {
            "200": jsonResponse("Updated list (or compact diff with ?compact=1)", { $ref: "#/components/schemas/CompactWriteResult" }),
            "403": errorResponse("OWNER_REQUIRED"),
            "409": errorResponse("REVISION_CONFLICT, IMPORT_TARGET_CHANGED, IMPORT_LINES_CHANGED, or OFFER_QTY_CONFLICT"),
            "422": errorResponse("INVALID_ITEMS or INVALID_IMPORT_COMMIT"),
          },
        },
      },
      "/api/members/{id}/import-lines": {
        parameters: [idParam("id", "Member UUID")],
        delete: {
          tags: ["Agent Imports"],
          summary: "Ignore all remaining unresolved import lines for a member",
          requestBody: mutationBody(),
          responses: { "200": jsonResponse("Count of skipped lines"), "403": errorResponse("OWNER_REQUIRED") },
        },
      },
      "/api/import-lines/{id}": {
        parameters: [idParam("id", "Import line UUID")],
        put: {
          tags: ["Agent Imports"],
          summary: "Manually resolve an unresolved import line to a Scryfall card",
          requestBody: mutationBody({ scryfallId: uuid, absoluteQty: { type: "integer", minimum: 1, maximum: 9999 } }, ["scryfallId", "absoluteQty"]),
          responses: { "200": jsonResponse("Resolved line"), "403": errorResponse("OWNER_REQUIRED"), "409": errorResponse("IMPORT_LINE_CONSUMED") },
        },
        delete: {
          tags: ["Agent Imports"],
          summary: "Ignore a single unresolved import line",
          requestBody: mutationBody(),
          responses: { "200": jsonResponse("Ignored line"), "404": errorResponse("LINE_NOT_FOUND") },
        },
      },
      "/api/members/{id}/trades": {
        parameters: [idParam("id", "Member UUID")],
        get: {
          tags: ["Trades, Deliveries & Borrows"],
          summary: "List completed trades for a member (cursor paginated)",
          parameters: [
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
            { name: "cursor", in: "query", schema: { type: "string" }, description: "Opaque base64url cursor returned in nextCursor" },
          ],
          responses: { "200": jsonResponse("Page of trades"), "400": errorResponse("INVALID_CURSOR") },
        },
      },
      "/api/members/{id}/deliveries": {
        parameters: [idParam("id", "Member UUID")],
        get: {
          tags: ["Trades, Deliveries & Borrows"],
          summary: "List open offers made by this member that need delivery",
          responses: { "200": jsonResponse("Open delivery items"), "404": errorResponse("MEMBER_NOT_FOUND") },
        },
      },
      "/api/members/{id}/borrows": {
        parameters: [idParam("id", "Member UUID")],
        get: {
          tags: ["Trades, Deliveries & Borrows"],
          summary: "List borrowed and lent cards for a member",
          responses: { "200": jsonResponse("Borrow records"), "404": errorResponse("MEMBER_NOT_FOUND") },
        },
      },
      "/api/wants/{id}": {
        parameters: [idParam("id", "Want UUID")],
        put: {
          tags: ["Members & Wantlists"],
          summary: "Toggle anyVersion on a want",
          requestBody: mutationBody({ anyVersion: { type: "boolean" } }, ["anyVersion"]),
          responses: { "200": jsonResponse("Updated list"), "403": errorResponse("OWNER_REQUIRED") },
        },
        delete: {
          tags: ["Members & Wantlists"],
          summary: "Delete a want",
          requestBody: mutationBody(),
          responses: { "200": jsonResponse("Deleted want"), "404": errorResponse("WANT_NOT_FOUND") },
        },
      },
      "/api/wants/{id}/printing": {
        parameters: [idParam("id", "Want UUID")],
        put: {
          tags: ["Members & Wantlists"],
          summary: "Change the representative printing of a want",
          requestBody: mutationBody({ scryfallId: uuid }, ["scryfallId"]),
          responses: {
            "200": jsonResponse("Updated printing"),
            "409": errorResponse("DUPLICATE_PRINTING or OFFER_EXISTS"),
            "422": errorResponse("INVALID_PRINTING"),
          },
        },
      },
      "/api/wants/{id}/printings": {
        parameters: [idParam("id", "Want UUID")],
        post: {
          tags: ["Members & Wantlists"],
          summary: "Add an acceptable alternative printing (max 12)",
          requestBody: mutationBody({ scryfallId: uuid }, ["scryfallId"]),
          responses: { "201": jsonResponse("Printing added"), "422": errorResponse("TOO_MANY_PRINTINGS") },
        },
      },
      "/api/wants/{id}/printings/{printingId}": {
        parameters: [idParam("id", "Want UUID"), idParam("printingId", "WantPrinting UUID")],
        delete: {
          tags: ["Members & Wantlists"],
          summary: "Remove an acceptable alternative printing",
          requestBody: mutationBody(),
          responses: { "200": jsonResponse("Removed printing"), "404": errorResponse("PRINTING_NOT_FOUND") },
        },
      },
      "/api/wants/{wantId}/offers": {
        parameters: [idParam("wantId", "Want UUID")],
        post: {
          tags: ["Offers"],
          summary: "Offer copies of a card to a want",
          requestBody: mutationBody({ offererId: uuid, qty: { type: "integer", minimum: 1, maximum: 9999 }, finish: { type: "string", enum: ["foil", "non-foil"] } }, ["offererId", "qty"]),
          responses: { "200": jsonResponse("Updated list"), "400": errorResponse("SELF_OFFER_NOT_ALLOWED"), "409": errorResponse("OFFER_EXISTS"), "422": errorResponse("OFFER_QTY_EXCEEDS_WANT") },
        },
      },
      "/api/offers/{id}": {
        parameters: [idParam("id", "Offer UUID")],
        patch: {
          tags: ["Offers"],
          summary: "Edit an open offer's quantity/finish or withdraw it",
          requestBody: mutationBody({
            status: { type: "string", enum: ["withdrawn"], description: "Set to withdrawn to withdraw the open offer" },
            qty: { type: "integer", minimum: 1, maximum: 9999, description: "New offered quantity (required when not withdrawing)" },
            finish: { type: "string", enum: ["foil", "non-foil"], description: "Optional new finish; preserves existing finish when omitted" },
          }),
          responses: {
            "200": jsonResponse("Updated list"),
            "403": errorResponse("OFFERER_REQUIRED"),
            "409": errorResponse("OFFER_NOT_OPEN"),
            "422": errorResponse("OFFER_QTY_EXCEEDS_WANT or INVALID_STATUS"),
          },
        },
        delete: {
          tags: ["Offers"],
          summary: "Withdraw/delete an offer",
          requestBody: mutationBody(),
          responses: { "200": jsonResponse("Deleted offer"), "404": errorResponse("OFFER_NOT_FOUND") },
        },
      },
      "/api/offers/{id}/done": {
        parameters: [idParam("id", "Offer UUID")],
        post: {
          tags: ["Offers", "Trades, Deliveries & Borrows"],
          summary: "Mark an open offer done and record a trade",
          requestBody: mutationBody(),
          responses: {
            "200": jsonResponse("Recorded trade and updated list"),
            "403": errorResponse("TRADE_PARTY_REQUIRED"),
            "404": errorResponse("OFFER_NOT_FOUND"),
            "409": errorResponse("OFFER_NOT_OPEN or OFFER_ALREADY_FINISHED"),
          },
        },
      },
      "/api/borrows": {
        post: {
          tags: ["Trades, Deliveries & Borrows"],
          summary: "Record a borrowed card between two members",
          requestBody: mutationBody({ borrowerId: uuid, lenderId: uuid, scryfallId: uuid, qty: { type: "integer", minimum: 1 } }, ["borrowerId", "lenderId", "scryfallId", "qty"]),
          responses: { "200": jsonResponse("Updated borrower list"), "422": errorResponse("INVALID_BORROW") },
        },
      },
      "/api/borrows/import": {
        post: {
          tags: ["Trades, Deliveries & Borrows"],
          summary: "Import outstanding borrows from a decklist",
          requestBody: mutationBody({ borrowerId: uuid, lenderId: uuid, text: { type: "string" } }, ["borrowerId", "lenderId", "text"]),
          responses: { "200": jsonResponse("Updated borrower list") },
        },
      },
      "/api/borrows/{id}": {
        parameters: [idParam("id", "Borrow UUID")],
        patch: {
          tags: ["Trades, Deliveries & Borrows"],
          summary: "Update borrow status (outstanding / returned)",
          requestBody: mutationBody({ status: { type: "string", enum: ["outstanding", "returned"] } }, ["status"]),
          responses: { "200": jsonResponse("Updated list") },
        },
      },
      "/api/cards/autocomplete": {
        get: {
          tags: ["Cards"],
          summary: "Autocomplete card names via Scryfall",
          parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }],
          responses: { "200": jsonResponse("Matching card names"), "503": errorResponse("CARD_LOOKUP_UNAVAILABLE") },
        },
      },
      "/api/cards/resolve": {
        get: {
          tags: ["Cards"],
          summary: "Resolve an exact card name (optionally set) to a card DTO",
          parameters: [
            { name: "name", in: "query", required: true, schema: { type: "string" } },
            { name: "set", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": jsonResponse("Resolved card"), "422": errorResponse("CARD_NOT_FOUND or INVALID_NAME") },
        },
      },
      "/api/cards/prints": {
        get: {
          tags: ["Cards"],
          summary: "List all printings of a card name",
          parameters: [{ name: "name", in: "query", required: true, schema: { type: "string" } }],
          responses: { "200": jsonResponse("Printings"), "422": errorResponse("CARD_NOT_FOUND") },
        },
      },
      "/api/cards/prices": {
        get: {
          tags: ["Cards"],
          summary: "Fetch USD / USD foil prices for up to 75 Scryfall IDs",
          parameters: [{ name: "ids", in: "query", required: true, schema: { type: "string", description: "Comma-separated Scryfall UUIDs" } }],
          responses: { "200": jsonResponse("Map of scryfallId to {usd, usdFoil}") },
        },
      },
    },
    components: {
      schemas: {
        Error: {
          type: "object",
          required: ["code", "message"],
          properties: {
            code: { type: "string", enum: [...ERROR_CODES] },
            message: { type: "string" },
            details: { description: "Optional structured context, e.g. {revision: 4} on REVISION_CONFLICT or {unmatched: [...]} on UNRESOLVED_LINES" },
            error: {
              type: "object",
              description: "Legacy mirror for older browser clients",
              properties: { code: { type: "string" }, message: { type: "string" }, details: {} },
            },
          },
        },
        CardQty: {
          type: "object",
          required: ["scryfallId", "cardName", "qty"],
          properties: { scryfallId: uuid, cardName: { type: "string" }, qty: { type: "integer" } },
        },
        CardQtyDelta: {
          type: "object",
          required: ["scryfallId", "cardName", "qty", "previousQty"],
          properties: { scryfallId: uuid, cardName: { type: "string" }, qty: { type: "integer" }, previousQty: { type: "integer" } },
        },
        CompactWriteResult: compactWrite,
      },
    },
  };
}
