import { readFoundation } from "@/server/read-foundation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await context.params;
  return readFoundation({ storeId }, (repo) => repo.catalogue(storeId));
}
