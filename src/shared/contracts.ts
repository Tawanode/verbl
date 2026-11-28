import { createHash } from "node:crypto";
import { z } from "zod";

export const idSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((id) => id.trim() === id && !/[\u0000-\u001f]/u.test(id));
export const versionSchema = z.number().int().nonnegative();

// Sort object keys recursively. Array order is significant for command clauses and quote lines.
export function fingerprint(value: unknown): string {
  const canonical = JSON.stringify(value, (_key, item: unknown) => {
    if (item !== null && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(
        Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    }
    return item;
  });
  return createHash("sha256").update(canonical).digest("hex");
}
