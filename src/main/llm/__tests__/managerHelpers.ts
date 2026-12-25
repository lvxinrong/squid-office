import type { LLMConversationLimits } from "../../../shared/llm";
import type {
  ConversationEvent,
  ConversationAccess,
  ConversationAccessAction,
  ConversationSendInput,
  ConversationSendReceipt,
  ConversationSnapshot
} from "../../../shared/llmConversation";
import { ConversationManager } from "../conversationManager";
import { FakeProvider, MemoryCredentialStore, type FakeScript } from "./fakes";
import { FakeWorkspaceAccess } from "./fakeWorkspace";

/** Deterministic millisecond clock injection for ConversationManager. */
export class VirtualClock {
  #now: number;

  constructor(start = 1_000) {
    this.#now = start;
  }

  readonly now = (): number => this.#now;

  set(value: number): void {
    this.#now = value;
  }

  advance(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new Error("advance 必须为非负数");
    this.#now += ms;
  }
}

interface ScheduledTask {
  readonly at: number;
  readonly order: number;
  readonly callback: () => void;
}

/**
 * Minimal deterministic virtual timer queue. Used by timeout/completion race
 * tests so they never rely on real wall-clock waits.
 */
export class VirtualScheduler {
  readonly #clock: VirtualClock;
  #tasks: ScheduledTask[] = [];
  #nextOrder = 0;

  constructor(clock: VirtualClock) {
    this.#clock = clock;
  }

  schedule(delayMs: number, callback: () => void): () => void {
    if (!Number.isFinite(delayMs) || delayMs < 0) {
      throw new Error("delayMs 必须为非负数");
    }
    const task: ScheduledTask = {
      at: this.#clock.now() + delayMs,
      order: this.#nextOrder++,
      callback
    };
    this.#tasks.push(task);
    return () => {
      const index = this.#tasks.indexOf(task);
      if (index >= 0) this.#tasks.splice(index, 1);
    };
  }

  advanceBy(ms: number): void {
    const target = this.#clock.now() + ms;
    for (;;) {
      const next = this.#earliestAtOrBefore(target);
      if (next === undefined) break;
      this.#tasks = this.#tasks.filter((task) => task !== next);
      this.#clock.set(next.at);
      next.callback();
    }
    this.#clock.set(target);
  }

  get pendingCount(): number {
    return this.#tasks.length;
  }

  #earliestAtOrBefore(target: number): ScheduledTask | undefined {
    let best: ScheduledTask | undefined;
    for (const task of this.#tasks) {
      if (task.at > target) continue;
      if (
        best === undefined ||
        task.at < best.at ||
        (task.at === best.at && task.order < best.order)
      ) {
        best = task;
      }
    }
    return best;
  }
}

export interface EventWaiter {
  readonly predicate: (event: ConversationEvent) => boolean;
  readonly resolve: (event: ConversationEvent) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly label: string;
}

/**
 * A promise-friendly event collector. waitFor uses a deferred resolved by the
 * listener; the timer is only a test guard and is always cleared on resolve.
 */
export class EventLog {
  readonly events: ConversationEvent[] = [];
  #waiters: EventWaiter[] = [];

  readonly listener = (event: ConversationEvent): void => {
    this.events.push(event);
    for (const waiter of [...this.#waiters]) {
      if (!waiter.predicate(event)) continue;
      this.#waiters = this.#waiters.filter((candidate) => candidate !== waiter);
      clearTimeout(waiter.timer);
      waiter.resolve(event);
    }
  };

  waitFor(
    predicate: (event: ConversationEvent) => boolean,
    label: string,
    timeoutMs = 2_000
  ): Promise<ConversationEvent> {
    const existing = this.events.find(predicate);
    if (existing !== undefined) return Promise.resolve(existing);
    return new Promise<ConversationEvent>((resolve, reject) => {
      const waiter: EventWaiter = {
        predicate,
        resolve,
        reject,
        label,
        timer: setTimeout(() => {
          this.#waiters = this.#waiters.filter((candidate) => candidate !== waiter);
          reject(new Error(`等待事件超时：${label}`));
        }, timeoutMs)
      };
      this.#waiters.push(waiter);
    });
  }

  waitForTerminal(requestId: string): Promise<ConversationEvent> {
    return this.waitFor(
      (event) =>
        event.requestId === requestId &&
        (event.type === "completed" ||
          event.type === "cancelled" ||
          event.type === "error"),
      `请求 ${requestId} 的终态`
    );
  }

  eventsFor(requestId: string): ConversationEvent[] {
    return this.events.filter((event) => event.requestId === requestId);
  }

  dispose(): void {
    for (const waiter of this.#waiters) clearTimeout(waiter.timer);
    this.#waiters = [];
  }
}

export interface ManagerHarnessOptions {
  readonly limits?: Partial<LLMConversationLimits>;
  readonly stream?: boolean;
  readonly now?: () => number;
  readonly maxConversations?: number;
  readonly maxActiveRequests?: number;
  readonly maxSubscriptionsPerConversation?: number;
}

export interface ManagerHarness {
  readonly provider: FakeProvider;
  readonly credentials: MemoryCredentialStore;
  readonly workspace: FakeWorkspaceAccess;
  readonly manager: ConversationManager;
}

export function createManagerHarness(
  options: ManagerHarnessOptions = {}
): ManagerHarness {
  const provider = new FakeProvider();
  const credentials = new MemoryCredentialStore();
  const workspace = new FakeWorkspaceAccess();
  const manager = new ConversationManager({
    provider,
    credentialStore: credentials,
    accessValidator: workspace,
    ...(options.limits === undefined ? {} : { limits: options.limits }),
    ...(options.stream === undefined ? {} : { stream: options.stream }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.maxConversations === undefined
      ? {}
      : { maxConversations: options.maxConversations }),
    ...(options.maxActiveRequests === undefined
      ? {}
      : { maxActiveRequests: options.maxActiveRequests }),
    ...(options.maxSubscriptionsPerConversation === undefined
      ? {}
      : { maxSubscriptionsPerConversation: options.maxSubscriptionsPerConversation })
  });
  return { provider, credentials, workspace, manager };
}

export function grant(
  workspace: FakeWorkspaceAccess,
  access: ConversationAccess,
  actions?: readonly ConversationAccessAction[]
): ConversationAccess {
  workspace.grant(access, actions);
  return access;
}

export interface SendAndWaitResult {
  readonly receipt: ConversationSendReceipt;
  readonly terminal: ConversationEvent;
  readonly events: ConversationEvent[];
  readonly snapshotBefore: ConversationSnapshot;
}

/** Subscribe, enqueue exactly one scripted reply, send, and await the terminal. */
export async function sendAndWait(
  manager: ConversationManager,
  provider: FakeProvider,
  access: ConversationAccess,
  conversationId: string,
  input: ConversationSendInput,
  script: FakeScript
): Promise<SendAndWaitResult> {
  const log = new EventLog();
  provider.enqueue(script);
  const subscription = manager.subscribe(access, conversationId, log.listener);
  try {
    const receipt = manager.sendMessage(access, conversationId, input);
    const terminal = await log.waitForTerminal(receipt.requestId);
    return {
      receipt,
      terminal,
      events: [...log.events],
      snapshotBefore: subscription.snapshot
    };
  } finally {
    subscription.unsubscribe();
    log.dispose();
  }
}
