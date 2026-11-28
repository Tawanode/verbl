import { read, type InvoicePath } from "@/server/commerce-http";
import { checkoutService } from "@/infrastructure/db/checkout-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = read((db, { storeId, invoiceId }: InvoicePath) =>
  checkoutService(db).invoice(storeId, invoiceId),
);
