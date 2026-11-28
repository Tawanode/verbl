import { mutation, type CartPath } from "@/server/commerce-http";
import { checkoutService } from "@/infrastructure/db/checkout-service";
import { checkoutRequest } from "@/application/checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = mutation(checkoutRequest, (db, { storeId, cartId }: CartPath, body) =>
  checkoutService(db).checkout(storeId, cartId, body),
);
