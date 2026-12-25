import type { LLMUsage } from "../../shared/llm";

/** Recursively freeze a plain data value returned to callers. */
export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Object.isFrozen(value)) return value;
  for (const key of Reflect.ownKeys(value)) {
    const child = (value as Record<PropertyKey, unknown>)[key];
    if (child !== null && typeof child === "object") deepFreeze(child);
  }
  Object.freeze(value);
  return value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Copy only normalized usage fields; never keep a provider-owned object. */
export function cloneUsage(usage: LLMUsage): LLMUsage {
  return {
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
    ...(usage.promptCacheHitTokens === undefined
      ? {}
      : { promptCacheHitTokens: usage.promptCacheHitTokens }),
    ...(usage.promptCacheMissTokens === undefined
      ? {}
      : { promptCacheMissTokens: usage.promptCacheMissTokens }),
    ...(usage.reasoningTokens === undefined ? {} : { reasoningTokens: usage.reasoningTokens })
  };
}
