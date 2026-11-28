import { readFoundation } from "@/server/read-foundation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return readFoundation({}, (repo) => repo.stores());
}
