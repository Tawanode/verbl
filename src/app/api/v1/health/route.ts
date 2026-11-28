import { getApplicationHealth } from "../../../../server/health";
import { database, ready } from "../../../../infrastructure/db/connection.mts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  const app = getApplicationHealth();
  let status = { connected: false, migrated: false, seeded: false };
  try {
    const db = database();
    status.connected = db.prepare("SELECT 1").pluck().get() === 1;
    status = { connected: status.connected, ...ready(db) };
  } catch {
    // Connectivity and migration failures must not disclose local paths.
  }
  const healthy = status.connected && status.migrated && status.seeded;
  return Response.json(
    { ready: healthy, services: { ...app.services, database: status } },
    {
      status: healthy ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
