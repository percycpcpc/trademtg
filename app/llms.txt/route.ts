import { LLMS_TXT } from "../../lib/agent-docs";

export const dynamic = "force-static";

export function GET() {
  return new Response(LLMS_TXT, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
