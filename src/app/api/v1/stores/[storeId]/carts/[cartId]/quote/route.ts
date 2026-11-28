import { mutation, type CartPath } from "@/server/commerce-http";
import { checkoutService } from "@/infrastructure/db/checkout-service";
import { quoteRequest } from "@/application/checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = mutation(quoteRequest, (db, { storeId, cartId }: CartPath, body) =>
  checkoutService(db).quote(storeId, cartId, body),
);
