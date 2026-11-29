import { managementService } from "@/infrastructure/db/management-service";
import { read, type StorePath } from "@/server/commerce-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = read((db, { storeId }: StorePath) =>
  managementService(db).customersOverview(storeId),
);
