import { mutation, read, type StorePath } from "@/server/commerce-http";
import { createCustomerRequest } from "@/application/catalogue";
import { catalogueService } from "@/infrastructure/db/catalogue-service";
import { accountsService } from "@/infrastructure/db/accounts-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = mutation(
  createCustomerRequest,
  (db, { storeId }: StorePath, body) => catalogueService(db).createCustomer(storeId, body),
  201,
);

export const GET = read((db, { storeId }: StorePath) => accountsService(db).customers(storeId));
