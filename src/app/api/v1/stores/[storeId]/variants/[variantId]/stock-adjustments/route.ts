import { mutation, type VariantPath } from "@/server/commerce-http";
import { accountsService } from "@/infrastructure/db/accounts-service";
import { adjustmentRequest } from "@/application/accounts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = mutation(adjustmentRequest, (db, { storeId, variantId }: VariantPath, body) =>
  accountsService(db).adjust(storeId, variantId, body),
);
