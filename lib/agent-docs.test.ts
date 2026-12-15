import { describe, expect, it } from "vitest";
import { buildOpenApiSpec, ERROR_CODES, LLMS_TXT } from "./agent-docs";
import { GET as openApiGet } from "../app/openapi.json/route";
import { GET as llmsGet } from "../app/llms.txt/route";

describe("agent discoverability", () => {
  it("serves an OpenAPI 3.1 document covering every TradeMTG API route", async () => {
    const res = openApiGet();
    expect(res.headers.get("content-type")).toContain("application/json");
    const spec = await res.json();
    expect(spec.openapi).toBe("3.1.0");
    const expectedPaths = [
      "/api/health",
      "/api/members",
      "/api/members/{id}",
      "/api/members/{id}/export",
      "/api/members/{id}/imports",
      "/api/members/{id}/imports/{batchId}",
      "/api/members/{id}/wants",
      "/api/members/{id}/trades",
      "/api/members/{id}/deliveries",
      "/api/members/{id}/borrows",
      "/api/members/{id}/import-lines",
      "/api/wants/{id}",
      "/api/wants/{id}/printing",
      "/api/wants/{id}/printings",
      "/api/wants/{id}/printings/{printingId}",
      "/api/wants/{wantId}/offers",
      "/api/offers/{id}",
      "/api/offers/{id}/done",
      "/api/borrows",
      "/api/borrows/import",
      "/api/borrows/{id}",
      "/api/import-lines/{id}",
      "/api/cards/autocomplete",
      "/api/cards/resolve",
      "/api/cards/prints",
      "/api/cards/prices",
    ];
    for (const path of expectedPaths) {
      expect(spec.paths[path], `missing OpenAPI path ${path}`).toBeDefined();
    }
    expect(spec.components.schemas.Error.properties.code.enum).toEqual(
      expect.arrayContaining([
        "REVISION_CONFLICT",
        "MEMBER_NOT_FOUND",
        "UNRESOLVED_LINES",
        "INVALID_LINE",
        "IDEMPOTENCY_KEY_REUSED",
      ]),
    );
    expect(ERROR_CODES).toContain("REVISION_CONFLICT");
    expect(JSON.stringify(spec)).toContain("expectedRevision");
    expect(JSON.stringify(spec)).toContain("requestId");
  });

  it("serves llms.txt in under 40 lines with the 3-call recipe and OpenAPI link", async () => {
    const res = llmsGet();
    expect(res.headers.get("content-type")).toContain("text/plain");
    const text = await res.text();
    expect(text).toBe(LLMS_TXT);
    const lines = text.trimEnd().split("\n");
    expect(lines.length).toBeLessThanOrEqual(40);
    expect(text).toContain("/openapi.json");
    expect(text).toContain("GET /api/members");
    expect(text).toContain("dryRun=1");
    expect(text).toContain('"commit": true');
    expect(text).toContain("GET /api/members/{id}/export");
  });

  it("buildOpenApiSpec is deterministic", () => {
    expect(buildOpenApiSpec()).toEqual(buildOpenApiSpec());
  });
});
