import { transactionsQuerySchema } from "@/application/management";
import { CommerceError } from "@/domain/commerce";
import { managementService } from "@/infrastructure/db/management-service";
import { read, type StorePath } from "@/server/commerce-http";
import { idSchema } from "@/shared/contracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = read((db, { storeId }: StorePath, url) => {
  const sp = url.searchParams;
  const limitRaw = sp.get("limit");
  const offsetRaw = sp.get("offset");
  const limit = limitRaw ? Number(limitRaw) : 50;
  const offset = offsetRaw ? Number(offsetRaw) : 0;
  if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(offset)) {
    throw new CommerceError(422, "INVALID_REQUEST", "Supply integer pagination bounds.");
  }
  const parsed = transactionsQuerySchema.safeParse({
    search: sp.get("search") || undefined,
    settlementKind: sp.get("settlementKind") || "ALL",
    fromDate: sp.get("fromDate") || undefined,
    toDate: sp.get("toDate") || undefined,
    limit,
    offset,
  });
  if (!parsed.success) {
    throw new CommerceError(422, "INVALID_REQUEST", "Invalid transaction filter parameters.");
  }
  const customerId = sp.get("customerId") || undefined;
  if (customerId !== undefined && !idSchema.safeParse(customerId).success) {
    throw new CommerceError(422, "INVALID_REQUEST", "Invalid customerId filter.");
  }
  return managementService(db).transactions(storeId, { ...parsed.data, customerId });
});
