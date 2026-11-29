import { overviewPeriodSchema } from "@/application/management";
import { CommerceError } from "@/domain/commerce";
import { managementService } from "@/infrastructure/db/management-service";
import { read, type StorePath } from "@/server/commerce-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = read((db, { storeId }: StorePath, url) => {
  const periodRaw = url.searchParams.get("period") ?? "today";
  const parsed = overviewPeriodSchema.safeParse(periodRaw);
  if (!parsed.success) {
    throw new CommerceError(422, "INVALID_REQUEST", "Select a valid period (today, 7d, or 30d).");
  }
  const date = url.searchParams.get("date") ?? undefined;
  return managementService(db).overview(storeId, parsed.data, date);
});
