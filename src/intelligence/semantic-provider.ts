import type { CatalogueEntry } from "../application/repositories";
import type { ParsedClause } from "./contracts";
import { parseTranscript } from "./parser";

export interface SemanticInterpretationContext {
  storeId?: string;
  locale?: string;
  catalogue?: readonly CatalogueEntry[];
}

export interface SemanticInterpretationResult {
  providerId: string;
  normalizedText: string;
  clauses: ParsedClause[];
  tooManyClauses: boolean;
}

/**
 * Pluggable interface for transcript-to-structured-AST interpretation.
 * Any model-based provider added in the future may only emit ParsedClause
 * proposals, which still pass deterministic catalogue, context, quantity, and
 * transactional financial validation before touching cart state.
 */
export interface SemanticInterpreterProvider {
  readonly id: string;
  readonly kind: "deterministic_grammar" | "local_llm" | "cloud_llm";
  interpret(
    text: string,
    context?: SemanticInterpretationContext,
  ): Promise<SemanticInterpretationResult> | SemanticInterpretationResult;
}

export class DeterministicGrammarSemanticProvider implements SemanticInterpreterProvider {
  readonly id = "deterministic-multilingual-grammar";
  readonly kind = "deterministic_grammar" as const;

  interpret(text: string, context?: SemanticInterpretationContext): SemanticInterpretationResult {
    const parsed = parseTranscript(text, context);
    return {
      providerId: this.id,
      normalizedText: parsed.normalizedText,
      clauses: parsed.clauses,
      tooManyClauses: parsed.tooManyClauses,
    };
  }
}

const defaultProvider = new DeterministicGrammarSemanticProvider();

export function getDefaultSemanticProvider(): SemanticInterpreterProvider {
  return defaultProvider;
}
