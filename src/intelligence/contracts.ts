import { z } from "zod";

export const MAX_COMMAND_CHARS = 500;
export const MAX_COMMAND_CLAUSES = 12;

const idSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((id) => id.trim() === id && !/[\u0000-\u001f]/u.test(id));
const versionSchema = z.number().int().nonnegative();

export const commandRequestSchema = z.strictObject({
  commandId: idSchema,
  source: z.enum(["voice", "text"]),
  expectedVersion: versionSchema,
  text: z
    .string()
    .max(MAX_COMMAND_CHARS, "Command exceeds the 500-character limit.")
    .refine((value) => value.trim().length > 0, "Enter or speak a billing command."),
  locale: z.string().trim().min(2).max(16).default("en-IN"),
  activeClarificationId: idSchema.optional(),
});

export type CommandRequest = z.infer<typeof commandRequestSchema>;

export interface Rational {
  numerator: number;
  denominator: number;
}

export type ParsedNumberResult =
  | { ok: true; value: Rational; raw: string }
  | { ok: false; reasonCode: "INVALID_QUANTITY" | "UNSUPPORTED_NUMBER"; raw: string };

export interface ParsedQuantitySpec {
  number?: ParsedNumberResult;
  unit?: string;
}

export interface TargetSelector {
  pricePoint?: string;
  attributes?: Record<string, string>;
  sku?: string;
}

export type ContextualRefKind = "pronoun_it" | "ordinal_first" | "same_last" | "confirm_pending";

export interface ScaleRatio {
  numerator: number;
  denominator: number;
}

export interface RepairCandidateSpec {
  label: string;
  quantity: number;
  unit?: string;
}

export interface UncertainNumberSpec {
  kind: "time_format" | "homophone" | "repetition";
  rawToken: string;
  candidates: RepairCandidateSpec[];
}

export type ParsedClause =
  | {
      kind: "ADD_ITEM";
      clauseIndex: number;
      raw: string;
      phrase: string;
      hasOrderCue?: boolean;
      quantity?: ParsedNumberResult;
      unit?: string;
      selector?: TargetSelector;
      spokenPriceMinor?: number;
      contextualRef?: ContextualRefKind;
      uncertainNumber?: UncertainNumberSpec;
      unresolvedUnitToken?: string;
    }
  | {
      kind: "SET_QUANTITY";
      clauseIndex: number;
      raw: string;
      phrase: string;
      quantity?: ParsedNumberResult;
      unit?: string;
      oldQuantity?: ParsedNumberResult;
      oldUnit?: string;
      selector?: TargetSelector;
      contextualRef?: ContextualRefKind;
      halfOfCurrent?: boolean;
      scaleMultiplier?: ScaleRatio;
      uncertainNumber?: UncertainNumberSpec;
    }
  | {
      kind: "INCREMENT_QUANTITY";
      clauseIndex: number;
      raw: string;
      phrase: string;
      quantity?: ParsedNumberResult;
      unit?: string;
      selector?: TargetSelector;
      contextualRef?: ContextualRefKind;
      percentageDelta?: ScaleRatio;
      uncertainNumber?: UncertainNumberSpec;
    }
  | {
      kind: "DECREMENT_QUANTITY";
      clauseIndex: number;
      raw: string;
      phrase: string;
      quantity?: ParsedNumberResult;
      unit?: string;
      selector?: TargetSelector;
      contextualRef?: ContextualRefKind;
      vagueQuantity?: boolean;
      fractionOfCurrent?: ScaleRatio;
      percentageDelta?: ScaleRatio;
      uncertainNumber?: UncertainNumberSpec;
    }
  | {
      kind: "REMOVE_ITEM";
      clauseIndex: number;
      raw: string;
      phrase: string;
      selector?: TargetSelector;
      contextualRef?: ContextualRefKind;
    }
  | {
      kind: "PROVIDE_QUANTITY";
      clauseIndex: number;
      raw: string;
      quantity: ParsedNumberResult;
      unit?: string;
    }
  | {
      kind: "RESOLVE_VARIANT";
      clauseIndex: number;
      raw: string;
      phrase?: string;
      unit?: string;
      optionIndex?: number;
      selector: TargetSelector;
      contextualRef?: ContextualRefKind;
    }
  | {
      kind: "DISCARD_PENDING";
      clauseIndex: number;
      raw: string;
      phrase?: string;
      discardAll?: boolean;
      targetActive?: boolean;
      contextualRef?: ContextualRefKind;
    }
  | {
      kind: "UNDO";
      clauseIndex: number;
      raw: string;
    }
  | {
      kind: "PREPARE_CHECKOUT";
      clauseIndex: number;
      raw: string;
    }
  | {
      kind: "QUERY_CART";
      clauseIndex: number;
      raw: string;
      queryType: "total" | "item_count" | "item_quantity" | "item_price";
      phrase?: string;
      selector?: TargetSelector;
      contextualRef?: ContextualRefKind;
    }
  | {
      kind: "PRINT_INVOICE";
      clauseIndex: number;
      raw: string;
      target: "current" | "last";
    }
  | {
      kind: "START_NEW_BILL";
      clauseIndex: number;
      raw: string;
    }
  | {
      kind: "REJECT";
      clauseIndex: number;
      raw: string;
      intent: string;
      reasonCode: string;
    };

export type CommandClientAction =
  | { kind: "PRINT_INVOICE"; invoiceId: string; invoiceNumber: string }
  | { kind: "START_NEW_BILL" }
  | { kind: "PROMPT_NEW_BILL" };
