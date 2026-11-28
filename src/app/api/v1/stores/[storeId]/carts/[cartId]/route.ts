import { readFoundation } from "@/server/read-foundation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ storeId: string; cartId: string }> },
) {
  const { storeId, cartId } = await context.params;
  return readFoundation({ storeId, cartId }, (repo) =>
    repo.draft(storeId, cartId),
  );
}
