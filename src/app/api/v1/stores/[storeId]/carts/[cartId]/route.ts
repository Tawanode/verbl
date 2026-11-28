import { read, type CartPath } from "@/server/commerce-http";
import { cartService } from "@/infrastructure/db/cart-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = read((db, { storeId, cartId }: CartPath) =>
  cartService(db).snapshot(storeId, cartId),
);
