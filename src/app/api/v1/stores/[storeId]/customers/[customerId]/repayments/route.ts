import { mutation, type CustomerPath } from "@/server/commerce-http";
import { accountsService } from "@/infrastructure/db/accounts-service";
import { repaymentRequest } from "@/application/accounts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = mutation(repaymentRequest, (db, { storeId, customerId }: CustomerPath, body) =>
  accountsService(db).repay(storeId, customerId, body),
);
