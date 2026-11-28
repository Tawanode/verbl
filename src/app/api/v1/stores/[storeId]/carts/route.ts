import { readFoundation } from "@/server/read-foundation";
import { z } from "zod";
import { mutation, type StorePath } from "@/server/commerce-http";
import { cartService } from "@/infrastructure/db/cart-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = mutation(
  z.strictObject({}),
  (db, { storeId }: StorePath) => cartService(db).create(storeId),
  201,
  true,
);

export async function GET(_request: Request, context: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await context.params;
  return readFoundation({ storeId }, (repo) => repo.carts(storeId));
}
