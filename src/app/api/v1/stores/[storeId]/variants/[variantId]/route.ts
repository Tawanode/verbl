import { editVariantRequest } from "@/application/catalogue";
import { catalogueService } from "@/infrastructure/db/catalogue-service";
import { mutation, type VariantPath } from "@/server/commerce-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = mutation(editVariantRequest, (db, { storeId, variantId }: VariantPath, body) =>
  catalogueService(db).edit(storeId, variantId, body),
);
