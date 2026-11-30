import type Database from "better-sqlite3";
import { CommerceError } from "../domain/commerce";
import { cartService } from "../infrastructure/db/cart-service";
import { repository } from "../infrastructure/db/repository";
import { selectBestTranscriptAlternative } from "./alternatives";
import type { CommandClientAction, CommandRequest } from "./contracts";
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
  const storeMeta = repo.stores().find((s) => s.id === storeId);
  const storeLocale = storeMeta?.locale ?? "en-IN";
  const storeName = storeMeta?.name;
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
      resolveClauseToStep(c, catalogue, preCart, [], null, body.activeClarificationId ?? null),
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

  const printClause = interpretation.clauses.find((c) => c.kind === "PRINT_INVOICE");
  let latestStoreInvoice: { id: string; invoiceNumber: string } | null = null;
  if (printClause?.kind === "PRINT_INVOICE" && printClause.target === "last") {
    latestStoreInvoice =
      db
        .prepare<[string], { id: string; invoiceNumber: string }>(
          "SELECT id, invoice_number AS invoiceNumber FROM invoices WHERE store_id=? ORDER BY issued_at DESC, id DESC LIMIT 1",
        )
        .get(storeId) ?? null;
  }

  const steps = interpretation.clauses.map(
    (clause) => (
      cart: Parameters<typeof resolveClauseToStep>[2],
      previous: Parameters<typeof resolveClauseToStep>[3],
      focusVariantId?: string | null,
    ) => {
      if (
        clause.kind === "PRINT_INVOICE" &&
        clause.target === "last" &&
        cart.items.length === 0 &&
        cart.pending.length === 0
      ) {
        if (!latestStoreInvoice) {
          return { kind: "REJECT" as const, intent: "PRINT_INVOICE", reasonCode: "NO_COMMITTED_INVOICE" };
        }
        return { kind: "PRINT_INVOICE" as const };
      }
      return resolveClauseToStep(
        clause,
        catalogue,
        cart,
        previous,
        focusVariantId,
        body.activeClarificationId ?? null,
      );
    },
  );

  const result = service.executeLanguage(storeId, cartId, body, steps, startedAt);

  let clientAction: CommandClientAction | undefined;
  if (
    result.outcomes.some((o) => o.intent === "PRINT_INVOICE" && o.status === "applied") &&
    latestStoreInvoice
  ) {
    clientAction = {
      kind: "PRINT_INVOICE",
      invoiceId: latestStoreInvoice.id,
      invoiceNumber: latestStoreInvoice.invoiceNumber,
    };
  } else if (result.outcomes.some((o) => o.intent === "START_NEW_BILL" && o.status === "applied")) {
    clientAction = { kind: "START_NEW_BILL" };
  } else if (
    result.outcomes.some((o) => o.intent === "START_NEW_BILL" && o.reasonCode === "NON_EMPTY_DRAFT")
  ) {
    clientAction = { kind: "PROMPT_NEW_BILL" };
  }

  return {
    ...result,
    clientAction,
    feedback: formatCommandFeedback(result.outcomes, result.cart, catalogue, storeLocale, preCart, {
      clauses: interpretation.clauses,
      clientAction,
      responseLocale: body.locale,
      originalText: body.text,
      storeName,
    }),
    diagnostics: {
      originalTranscript: body.text,
      normalizedTranscript: interpretation.normalizedText,
      providerId: interpretation.providerId,
    },
  };
}
