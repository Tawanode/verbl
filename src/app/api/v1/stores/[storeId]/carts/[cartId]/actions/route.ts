import { mutation, type CartPath } from "@/server/commerce-http";
import { cartService } from "@/infrastructure/db/cart-service";
import { actionRequest } from "@/application/cart";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = mutation(actionRequest, (db, { storeId, cartId }: CartPath, body) =>
  cartService(db).execute(storeId, cartId, body),
);
