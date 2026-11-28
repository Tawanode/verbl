import { CommerceError } from "../domain/commerce";
import { idSchema } from "../shared/contracts";

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function validateIds(params: Record<string, string | undefined>) {
  if (!Object.values(params).every((id) => idSchema.safeParse(id).success))
    throw new CommerceError(400, "INVALID_ID", "Invalid resource identifier.");
}

export function httpError(error: unknown) {
  if (error instanceof CommerceError)
    return json({ error: { code: error.code, message: error.message } }, error.status);
  const code = error instanceof Error && "code" in error ? String(error.code) : "";
  if (/^(SQLITE_(BUSY|LOCKED|CANTOPEN|READONLY)(_|$)|EACCES$|ENOENT$)/.test(code))
    return json(
      {
        error: {
          code: "DATABASE_UNAVAILABLE",
          message: "Database unavailable. Retry the same request.",
        },
      },
      503,
    );
  return json(
    { error: { code: "INTERNAL_ERROR", message: "Unable to complete the requested operation." } },
    500,
  );
}
