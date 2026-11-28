import { read, type StorePath } from "@/server/commerce-http";
import { accountsService } from "@/infrastructure/db/accounts-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = read((db, { storeId }: StorePath, url) =>
  accountsService(db).summary(storeId, url.searchParams.get("date") ?? undefined),
);
