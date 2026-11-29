import { updateStoreSettingsRequest } from "@/application/management";
import { managementService } from "@/infrastructure/db/management-service";
import { mutation, read, type StorePath } from "@/server/commerce-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = read((db, { storeId }: StorePath) =>
  managementService(db).storeSettings(storeId),
);

export const PATCH = mutation(
  updateStoreSettingsRequest,
  (db, { storeId }: StorePath, body) => managementService(db).updateStoreSettings(storeId, body),
);
