"use client";

import { AlertTriangle, HelpCircle, Search, Trash2 } from "lucide-react";
import { storedProposal, type CartAction } from "@/application/cart-contracts";
import type { CartSnapshot } from "@/application/cart";
import type { CatalogueEntry } from "@/application/repositories";
import { formatRateBasis } from "./format";

interface ClarificationListProps {
  pending: CartSnapshot["pending"];
  catalogue: CatalogueEntry[];
  currencyCode: string;
  currencyScale: number;
  locale: string;
  busy: boolean;
  onAction: (actions: CartAction[], feedback?: string) => Promise<boolean>;
  onSearchCatalogue: (initialQuery: string) => void;
}

function describeReason(kind: string, reasonCode?: string, missingSlot?: string): string {
  if (reasonCode === "UNCERTAIN_NUMBER" || missingSlot === "NUMBER_CONFIRM") return "Confirm quantity";
  if (missingSlot === "TARGET") return "Confirm cart item";
  if (missingSlot === "PRODUCT" || reasonCode === "MISSING_PRODUCT") return "Choose product";
  if (missingSlot === "QUANTITY" || reasonCode === "MISSING_QUANTITY") return "Specify quantity";
  if (missingSlot === "UNIT") return "Specify unit";
  if (reasonCode === "FUZZY_MATCH") return "Confirm suggested match";
  if (kind === "AMBIGUOUS_SKU") return "Choose product variant";
  if (kind === "AMBIGUOUS_TARGET") return "Choose which cart line";
  if (kind === "UNKNOWN_PRODUCT") return "Not in store catalogue";
  if (kind === "INVALID_UNIT") return "Invalid unit";
  return "Needs confirmation";
}

function formatRequestedOperation(
  proposal: {
    intent?: string;
    scaleMultiplier?: { numerator: number; denominator: number };
    percentageDelta?: { numerator: number; denominator: number };
  } | null,
): string | null {
  if (!proposal) return null;
  if (proposal.scaleMultiplier) {
    const { numerator, denominator } = proposal.scaleMultiplier;
    if (numerator === 1 && denominator === 2) return "आधा / half of cart";
    return `×${numerator}/${denominator}`;
  }
  if (proposal.percentageDelta) {
    const sign = proposal.intent === "DECREMENT_QUANTITY" ? "-" : "+";
    return `${sign}${proposal.percentageDelta.numerator}%`;
  }
  return null;
}

function formatRequestedQuantity(quantity: unknown): string | null {
  if (!quantity || typeof quantity !== "object") return null;
  const q = quantity as { value?: string | number; numerator?: number; denominator?: number; unit?: string };
  if (q.value !== undefined && q.unit) return `${q.value} ${q.unit}`;
  if (q.numerator !== undefined && q.denominator !== undefined && q.unit) {
    const decimal = Number((q.numerator / q.denominator).toFixed(3));
    return `${decimal} ${q.unit}`;
  }
  return null;
}

export function ClarificationList({
  pending,
  catalogue,
  currencyCode,
  currencyScale,
  locale,
  busy,
  onAction,
  onSearchCatalogue,
}: ClarificationListProps) {
  if (pending.length === 0) return null;

  const byId = new Map(catalogue.map((c) => [c.variantId, c]));

  return (
    <section aria-label="Pending clarifications" className="space-y-3">
      {pending.map((item) => {
        const parsed = storedProposal.safeParse(item.proposal);
        const proposal = parsed.success ? parsed.data : null;
        const requestedQty = formatRequestedQuantity(proposal?.quantity);
        const requestedOp = formatRequestedOperation(proposal);
        const candidates = item.candidateIds
          .map((id) => byId.get(id))
          .filter((entry): entry is CatalogueEntry => entry !== undefined);
        const isUnknown = item.kind === "UNKNOWN_PRODUCT" || candidates.length === 0;

        return (
          <div
            key={item.id}
            className="rounded-card border border-[#D97706]/45 bg-warning-bg p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-warning">
                  {isUnknown ? (
                    <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>Needs confirmation · {describeReason(item.kind, proposal?.reasonCode, proposal?.missingSlot)}</span>
                </div>
                <p className="text-sm font-semibold text-foreground">
                  {proposal ? (
                    <>
                      “{proposal.phrase}”
                      {requestedQty ? (
                        <span className="ml-1.5 font-normal text-muted-foreground">
                          ({requestedQty})
                        </span>
                      ) : requestedOp ? (
                        <span className="ml-1.5 font-normal text-muted-foreground">
                          ({requestedOp})
                        </span>
                      ) : null}
                    </>
                  ) : (
                    "Pending item"
                  )}
                </p>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void onAction(
                    [{ kind: "DISCARD_PENDING", clarificationId: item.id }],
                    "Discarded pending clarification.",
                  )
                }
                className="inline-flex min-h-10 items-center gap-1.5 rounded-control border border-border bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:border-danger hover:text-danger disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Discard</span>
              </button>
            </div>

            {proposal?.repairOptions && proposal.repairOptions.length > 0 && candidates[0] ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {proposal.repairOptions.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void onAction(
                        [
                          {
                            kind: "RESOLVE_VARIANT",
                            clarificationId: item.id,
                            variantId: candidates[0].variantId,
                            quantity: opt.quantity,
                          },
                        ],
                        `Selected ${opt.label} for ${candidates[0].label}.`,
                      )
                    }
                    className="flex min-h-11 items-center rounded-control border border-control-border bg-surface px-3.5 py-2 text-sm font-semibold text-foreground transition-colors hover:border-foreground hover:bg-primary/20 disabled:opacity-50"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            ) : candidates.length > 0 && proposal?.missingSlot === "QUANTITY" ? (
              <p className="mt-3 text-xs text-warning">
                Specify or speak the quantity (e.g. &ldquo;850 ग्राम&rdquo; or &ldquo;2 pieces&rdquo;) to complete {candidates[0].label}.
              </p>
            ) : candidates.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {candidates.map((candidate) => (
                  <button
                    key={candidate.variantId}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void onAction(
                        [
                          {
                            kind: "RESOLVE_VARIANT",
                            clarificationId: item.id,
                            variantId: candidate.variantId,
                          },
                        ],
                        `Selected ${candidate.label}.`,
                      )
                    }
                    className="flex min-h-11 flex-col items-start rounded-control border border-control-border bg-surface px-3.5 py-2 text-left transition-colors hover:border-foreground hover:bg-primary/20 disabled:opacity-50"
                  >
                    <span className="text-sm font-semibold text-foreground">
                      {candidate.label}
                    </span>
                    <span className="tabular-nums text-xs text-muted-foreground">
                      {formatRateBasis(
                        candidate.rateMinor,
                        candidate.priceBasisQty,
                        candidate.dimension,
                        candidate.displayUnit,
                        currencyCode,
                        currencyScale,
                        locale,
                      )}{" "}
                      · {candidate.stockQty} in stock
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-warning">
                <span>
                  Unknown item — no price is invented. Select a matching product from the catalogue or discard.
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSearchCatalogue(proposal?.phrase ?? "")}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-control border border-control-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Search catalogue</span>
                </button>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
