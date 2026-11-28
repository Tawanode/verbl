import { z } from "zod";
import { idSchema, versionSchema } from "../shared/contracts";

export const MAX_COMMAND_CHARS = 500;
export const MAX_COMMAND_CLAUSES = 12;

export const commandRequestSchema = z.strictObject({
  commandId: idSchema,
  source: z.enum(["voice", "text"]),
  expectedVersion: versionSchema,
  text: z
    .string()
    .max(MAX_COMMAND_CHARS, "Command exceeds the 500-character limit.")
    .refine((value) => value.trim().length > 0, "Enter or speak a billing command."),
  locale: z.string().trim().min(2).max(16).default("en-IN"),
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

export type ParsedClause =
  | {
      kind: "ADD_ITEM";
      clauseIndex: number;
      raw: string;
      phrase: string;
      quantity?: ParsedNumberResult;
      unit?: string;
      selector?: TargetSelector;
      spokenPriceMinor?: number;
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
    }
  | {
      kind: "INCREMENT_QUANTITY";
      clauseIndex: number;
      raw: string;
      phrase: string;
      quantity?: ParsedNumberResult;
      unit?: string;
      selector?: TargetSelector;
    }
  | {
      kind: "REMOVE_ITEM";
      clauseIndex: number;
      raw: string;
      phrase: string;
      selector?: TargetSelector;
    }
  | {
      kind: "RESOLVE_VARIANT";
      clauseIndex: number;
      raw: string;
      phrase?: string;
      selector: TargetSelector;
    }
  | {
      kind: "DISCARD_PENDING";
      clauseIndex: number;
      raw: string;
      phrase?: string;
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
      kind: "REJECT";
      clauseIndex: number;
      raw: string;
      intent: string;
      reasonCode: string;
    };
