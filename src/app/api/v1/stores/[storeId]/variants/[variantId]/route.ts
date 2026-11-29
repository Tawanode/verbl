import { editVariantRequest } from "@/application/catalogue";
import { catalogueService } from "@/infrastructure/db/catalogue-service";
import { managementService } from "@/infrastructure/db/management-service";
import { mutation, read, type VariantPath } from "@/server/commerce-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = read((db, { storeId, variantId }: VariantPath) =>
  managementService(db).variantDetails(storeId, variantId),
);

export const PATCH = mutation(editVariantRequest, (db, { storeId, variantId }: VariantPath, body) =>
  catalogueService(db).edit(storeId, variantId, body),
);
