import { read, type StorePath } from "@/server/commerce-http";
import { checkoutService } from "@/infrastructure/db/checkout-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = read((db, { storeId }: StorePath) => checkoutService(db).invoices(storeId));
