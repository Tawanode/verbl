import { getApplicationHealth } from "../../../../server/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(getApplicationHealth(), {
    headers: { "Cache-Control": "no-store" },
  });
}
