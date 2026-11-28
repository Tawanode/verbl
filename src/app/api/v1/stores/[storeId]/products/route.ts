import { readFoundation } from "@/server/read-foundation";
import { createProductRequest } from "@/application/catalogue";
import { catalogueService } from "@/infrastructure/db/catalogue-service";
import { mutation, type StorePath } from "@/server/commerce-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = mutation(
  createProductRequest,
  (db, { storeId }: StorePath, body) => catalogueService(db).create(storeId, body),
  201,
);

export async function GET(_request: Request, context: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await context.params;
  return readFoundation({ storeId }, (repo) => repo.catalogue(storeId));
}
