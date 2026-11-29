import type Database from "better-sqlite3";
import { CommerceError } from "../domain/commerce";
import { cartService } from "../infrastructure/db/cart-service";
import { repository } from "../infrastructure/db/repository";
import { selectBestTranscriptAlternative } from "./alternatives";
import type { CommandRequest } from "./contracts";
import { resolveClauseToStep } from "./context-resolver";
import { formatCommandFeedback } from "./feedback";
import { getDefaultSemanticProvider } from "./semantic-provider";

export function executeVoiceOrTextCommand(
  db: Database.Database,
  storeId: string,
  cartId: string,
  body: CommandRequest,
) {
  const startedAt = performance.now();
  const repo = repository(db);
  const catalogue = repo.catalogue(storeId);
  const storeLocale = repo.stores().find((s) => s.id === storeId)?.locale ?? "en-IN";
  const semanticProvider = getDefaultSemanticProvider();
  const service = cartService(db);
  const preCart = service.snapshot(storeId, cartId);

  let interpretation = semanticProvider.interpret(body.text, {
    storeId,
    locale: storeLocale,
    catalogue,
  });
  if ("then" in interpretation) {
    throw new CommerceError(500, "INTERNAL_ERROR", "Async semantic provider is not supported in synchronous transaction.");
  }

  // Bounded context-sensitive phonetic recovery when primary grammar fails to resolve cleanly
  if (!interpretation.tooManyClauses && interpretation.clauses.length > 0) {
    const initialSteps = interpretation.clauses.map((c) =>
      resolveClauseToStep(c, catalogue, preCart, [], null),
    );
    const hasUnresolvedFailure = initialSteps.some(
      (s) =>
        s.kind === "REJECT" ||
        (s.kind === "PENDING_CLARIFICATION" && s.reason === "UNKNOWN_PRODUCT"),
    );
    if (hasUnresolvedFailure) {
      const recovered = selectBestTranscriptAlternative(
        [{ text: body.text }],
        catalogue,
        preCart,
      );
      if (recovered.status === "selected" && recovered.reason === "alternative_matched") {
        const retryInterp = semanticProvider.interpret(recovered.text, {
          storeId,
          locale: storeLocale,
          catalogue,
        });
        if (!("then" in retryInterp) && !retryInterp.tooManyClauses) {
          interpretation = retryInterp;
        }
      }
    }
  }

  if (interpretation.tooManyClauses) {
    throw new CommerceError(422, "INVALID_CLAUSES", "Use one to twelve clauses per command.");
  }

  const steps = interpretation.clauses.map(
    (clause) => (
      cart: Parameters<typeof resolveClauseToStep>[2],
      previous: Parameters<typeof resolveClauseToStep>[3],
      focusVariantId?: string | null,
    ) => resolveClauseToStep(clause, catalogue, cart, previous, focusVariantId),
  );

  const result = service.executeLanguage(storeId, cartId, body, steps, startedAt);
  return {
    ...result,
    feedback: formatCommandFeedback(result.outcomes, result.cart, catalogue, storeLocale, preCart),
    diagnostics: {
      originalTranscript: body.text,
      normalizedTranscript: interpretation.normalizedText,
      providerId: interpretation.providerId,
    },
  };
}
