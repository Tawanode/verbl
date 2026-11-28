import { commandRequestSchema } from "@/intelligence/contracts";
import { executeVoiceOrTextCommand } from "@/intelligence/command-service";
import { mutation, type CartPath } from "@/server/commerce-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = mutation(commandRequestSchema, (db, { storeId, cartId }: CartPath, body) =>
  executeVoiceOrTextCommand(db, storeId, cartId, body),
);
