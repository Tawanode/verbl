import { read, type CustomerPath } from "@/server/commerce-http";
import { accountsService } from "@/infrastructure/db/accounts-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = read((db, { storeId, customerId }: CustomerPath) =>
  accountsService(db).ledger(storeId, customerId),
);
