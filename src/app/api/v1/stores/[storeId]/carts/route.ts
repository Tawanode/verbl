import { readFoundation } from "@/server/read-foundation";
import { z } from "zod";
import { mutation, type StorePath } from "@/server/commerce-http";
import { cartService } from "@/infrastructure/db/cart-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = mutation(
  z.strictObject({ playground: z.boolean().optional() }),
  (db, { storeId }: StorePath, body) => cartService(db).create(storeId, body),
  201,
  true,
);

export async function GET(_request: Request, context: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await context.params;
  return readFoundation({ storeId }, (repo) => repo.carts(storeId));
}
