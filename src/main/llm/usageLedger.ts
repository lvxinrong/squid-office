import type { LLMUsage } from "../../shared/llm";
import type {
  ConversationRequestUsage,
  ConversationUsageSummary
} from "../../shared/llmConversation";
import { cloneUsage, deepFreeze } from "./conversationUtils";

/**
 * Process-local ledger for finalized requests. A request is inserted exactly
 * once at its terminal transition; duplicate inserts are ignored. It stores no
 * response text, no API Key and no request input.
 */
export class ConversationUsageLedger {
  readonly #records = new Map<string, ConversationRequestUsage>();

  get size(): number {
    return this.#records.size;
  }

  /** Returns false if the requestId was already recorded (never overwrites). */
  record(entry: ConversationRequestUsage): boolean {
    if (this.#records.has(entry.requestId)) return false;
    const scope =
      entry.scope.kind === "workspace"
        ? { kind: "workspace" as const, workspaceId: entry.scope.workspaceId }
        : { kind: "institute" as const };
    const stored = deepFreeze<ConversationRequestUsage>({
      ...entry,
      scope,
      usage: entry.usage === null ? null : cloneUsage(entry.usage),
      error: entry.error === null ? null : { ...entry.error }
    });
    this.#records.set(entry.requestId, stored);
    return true;
  }

  get(requestId: string): ConversationRequestUsage | null {
    return this.#records.get(requestId) ?? null;
  }

  getAll(): readonly ConversationRequestUsage[] {
    return [...this.#records.values()];
  }

  clear(): void {
    this.#records.clear();
  }

  summarize(
    filter: (entry: ConversationRequestUsage) => boolean = () => true
  ): ConversationUsageSummary {
    const matching = this.getAll().filter(filter);
    let successful = 0;
    let failed = 0;
    let cancelled = 0;
    let requestsWithUsage = 0;
    let requestsWithoutUsage = 0;

    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let promptCacheHitTokens = 0;
    let promptCacheMissTokens = 0;
    let reasoningTokens = 0;
    let allCacheHitDefined = true;
    let allCacheMissDefined = true;
    let allReasoningDefined = true;

    for (const record of matching) {
      if (record.outcome === "completed") successful += 1;
      else if (record.outcome === "failed") failed += 1;
      else cancelled += 1;

      if (record.usage === null) {
        requestsWithoutUsage += 1;
        continue;
      }
      requestsWithUsage += 1;
      const usage = record.usage;
      promptTokens += usage.promptTokens;
      completionTokens += usage.completionTokens;
      totalTokens += usage.totalTokens;

      if (usage.promptCacheHitTokens === undefined) allCacheHitDefined = false;
      else promptCacheHitTokens += usage.promptCacheHitTokens;

      if (usage.promptCacheMissTokens === undefined) allCacheMissDefined = false;
      else promptCacheMissTokens += usage.promptCacheMissTokens;

      if (usage.reasoningTokens === undefined) allReasoningDefined = false;
      else reasoningTokens += usage.reasoningTokens;
    }

    const knownUsage: LLMUsage | null =
      requestsWithUsage === 0
        ? null
        : {
            promptTokens,
            completionTokens,
            totalTokens,
            ...(allCacheHitDefined ? { promptCacheHitTokens } : {}),
            ...(allCacheMissDefined ? { promptCacheMissTokens } : {}),
            ...(allReasoningDefined ? { reasoningTokens } : {})
          };

    const total = matching.length;
    return deepFreeze<ConversationUsageSummary>({
      requests: { total, successful, failed, cancelled },
      knownUsage,
      requestsWithUsage,
      requestsWithoutUsage,
      usageComplete: requestsWithoutUsage === 0
    });
  }
}
