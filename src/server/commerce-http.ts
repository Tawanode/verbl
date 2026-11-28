import type { z } from "zod";
import { CommerceError } from "../domain/commerce";
import { database } from "../infrastructure/db/connection.mts";
import { repository } from "../infrastructure/db/repository";
import { httpError, json, validateIds } from "./http";

type StoreParams = { storeId: string };
type Connection = ReturnType<typeof database>;

// The pinned Node runtime exposes the original JSON number to the reviver.
// A fractional piece or minor unit must not round to an integer during decoding.
function exactNumbers(_key: string, value: unknown, context?: { source?: string }) {
  if (
    typeof value === "number" &&
    (!Number.isSafeInteger(value) || !/^-?\d+$/.test(context?.source ?? ""))
  ) {
    throw new CommerceError(
      422,
      "INVALID_REQUEST",
      "Use integer JSON numbers and decimal strings for fractional quantities.",
    );
  }
  return value;
}

async function respond<P extends StoreParams>(
  params: Promise<P>,
  status: number,
  work: (db: Connection, path: P) => unknown,
) {
  try {
    const path = await params;
    validateIds(path);
    const db = database();
    if (!repository(db).hasStore(path.storeId))
      throw new CommerceError(404, "NOT_FOUND", "Store not found.");
    return json(await work(db, path), status);
  } catch (error) {
    return httpError(error);
  }
}

export function read<P extends StoreParams>(work: (db: Connection, path: P, url: URL) => unknown) {
  return (req: Request, ctx: { params: Promise<P> }) =>
    respond(ctx.params, 200, (db, path) => work(db, path, new URL(req.url)));
}

export function mutation<P extends StoreParams, T>(
  schema: z.ZodType<T>,
  work: (db: Connection, path: P, body: T) => unknown,
  status = 200,
  allowEmpty = false,
) {
  return (req: Request, ctx: { params: Promise<P> }) =>
    respond(ctx.params, status, async (db, path) => {
      const raw = await req.text();
      let value: unknown;
      try {
        value = !raw && allowEmpty ? {} : JSON.parse(raw, exactNumbers);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw new CommerceError(400, "INVALID_JSON", "Supply a valid JSON request.");
      }
      const parsed = schema.safeParse(value);
      if (!parsed.success) {
        const field = parsed.error.issues[0]?.path.map(String).join(".");
        throw new CommerceError(
          422,
          "INVALID_REQUEST",
          field ? "Check the request field " + field + "." : "Check the request fields.",
        );
      }
      return work(db, path, parsed.data);
    });
}

export type StorePath = StoreParams;
export type CartPath = StoreParams & { cartId: string };
export type VariantPath = StoreParams & { variantId: string };
export type CustomerPath = StoreParams & { customerId: string };
export type InvoicePath = StoreParams & { invoiceId: string };
