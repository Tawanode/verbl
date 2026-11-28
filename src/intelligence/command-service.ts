import type Database from "better-sqlite3";
import { CommerceError } from "../domain/commerce";
import { cartService } from "../infrastructure/db/cart-service";
import { repository } from "../infrastructure/db/repository";
import type { CommandRequest } from "./contracts";
import { resolveClauseToStep } from "./context-resolver";
import { formatCommandFeedback } from "./feedback";
import { parseTranscript } from "./parser";

export function executeVoiceOrTextCommand(
  db: Database.Database,
  storeId: string,
  cartId: string,
  body: CommandRequest,
) {
  const startedAt = performance.now();
  const parsed = parseTranscript(body.text);
  if (parsed.tooManyClauses) {
    throw new CommerceError(422, "INVALID_CLAUSES", "Use one to twelve clauses per command.");
  }

  const repo = repository(db);
  const catalogue = repo.catalogue(storeId);
  const storeLocale = repo.stores().find((s) => s.id === storeId)?.locale ?? "en-IN";
  const steps = parsed.clauses.map(
    (clause) => (cart: Parameters<typeof resolveClauseToStep>[2], previous: Parameters<typeof resolveClauseToStep>[3]) =>
      resolveClauseToStep(clause, catalogue, cart, previous),
  );

  const result = cartService(db).executeLanguage(storeId, cartId, body, steps, startedAt);
  return {
    ...result,
    feedback: formatCommandFeedback(result.outcomes, result.cart, catalogue, storeLocale),
  };
}
