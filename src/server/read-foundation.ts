import { z } from "zod";
import type { FoundationRepository } from "../application/repositories";
import { database } from "../infrastructure/db/connection.mts";
import { withRepositories } from "../infrastructure/db/repository";

const id = z.string().trim().min(1).max(128);
export function readFoundation(
  params: { storeId?: string; cartId?: string },
  read: (repo: FoundationRepository) => unknown,
) {
  const headers = { "Cache-Control": "no-store" };
  if (!Object.values(params).every((value) => id.safeParse(value).success)) {
    return Response.json(
      {
        error: { code: "INVALID_ID", message: "Invalid resource identifier." },
      },
      { status: 400, headers },
    );
  }
  try {
    const data = withRepositories(database(), (repo) =>
      params.storeId && !repo.hasStore(params.storeId) ? undefined : read(repo),
    );
    if (data === undefined)
      return Response.json(
        { error: { code: "NOT_FOUND", message: "Resource not found." } },
        { status: 404, headers },
      );
    return Response.json(data, { headers });
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      [
        "SQLITE_BUSY",
        "SQLITE_LOCKED",
        "SQLITE_CANTOPEN",
        "SQLITE_READONLY",
        "EACCES",
        "ENOENT",
      ].includes(String(error.code))
    ) {
      return Response.json(
        {
          error: {
            code: "DATABASE_UNAVAILABLE",
            message: "Database unavailable.",
          },
        },
        { status: 503, headers },
      );
    }
    return Response.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Unable to read the requested resource.",
        },
      },
      { status: 500, headers },
    );
  }
}
