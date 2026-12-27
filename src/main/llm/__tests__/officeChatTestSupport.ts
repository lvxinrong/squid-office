import type { LLMConversationMessage, LLMUsage } from "../../../shared/llm";
import type {
  ConversationAccess,
  ConversationEvent,
  ConversationSnapshot
} from "../../../shared/llmConversation";
import type { ChatPort, ChatTarget } from "../officeChatPort";
import { ManagerChatPort, OfficeConversationService } from "../officeConversationService";
import {
  OfficeConversationServer,
  RemoteOfficeChatPort
} from "../officeConversationRemote";
import { SimulatedChatTransport } from "../officeConversationTransport";
import { waitUntil } from "./fakes";
import { workspaceAccess } from "./fakeWorkspace";
import {
  createManagerHarness,
  type ManagerHarness,
  type ManagerHarnessOptions
} from "./managerHelpers";

interface LastCompleted {
  readonly requestId: string;
  readonly text: string;
  readonly usage: LLMUsage | null;
}

/**
 * Test-only view stand-in for the shared Office conversation script.
 *
 * It follows the view contract:
 * - subscribe first and buffer events;
 * - read snapshot afterwards, set cursor=lastSeq, then apply only contiguous
 *   increment events with seq > cursor;
 * - ignore seq <= cursor duplicate/old events and reject old contextEpoch;
 * - on disconnect wait for explicit new start() (subscribe + snapshot);
 * - completed.text replaces streamed deltas, terminal is displayed once.
 */
export class OfficeChatView {
  readonly target: ChatTarget;
  connected = false;
  contextEpoch: number | null = null;
  cursor = 0;
  messages: LLMConversationMessage[] = [];
  partialText = "";
  activeRequestId: string | null = null;
  lastCompleted: LastCompleted | null = null;
  readonly terminalRequestIds: string[] = [];
  readonly receivedEvents: ConversationEvent[] = [];
  disconnectCount = 0;
  resyncCount = 0;

  readonly #port: ChatPort;
  #generation = 0;
  #unsubscribe: (() => void) | null = null;
  #ready = false;
  #buffer: ConversationEvent[] = [];
  #resyncScheduled = false;

  constructor(port: ChatPort, target: ChatTarget) {
    this.#port = port;
    this.target = target;
  }

  /** Subscribe first, then read snapshot, then reconcile buffered events. */
  async start(): Promise<void> {
    const generation = ++this.#generation;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#ready = false;
    this.#buffer = [];

    const unsubscribe = await this.#port.subscribe(
      this.target,
      (event) => this.#onEvent(generation, event),
      () => this.#onDisconnect(generation)
    );
    if (generation !== this.#generation) {
      unsubscribe();
      return;
    }
    this.#unsubscribe = unsubscribe;
    this.connected = true;

    const snapshot = await this.#port.snapshot(this.target);
    if (generation !== this.#generation) return; // a newer generation owns the view
    this.#applySnapshot(snapshot, generation);
  }

  async resync(): Promise<void> {
    this.resyncCount += 1;
    await this.start();
  }

  /** Simulate a delayed/replayed old event delivered to the current view. */
  replayEvent(event: ConversationEvent): void {
    this.#onEvent(this.#generation, event);
  }

  close(): void {
    this.#generation += 1;
    this.#ready = false;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.connected = false;
  }

  async waitFor(predicate: () => boolean, label: string): Promise<void> {
    await waitUntil(predicate, label);
  }

  #onEvent(generation: number, event: ConversationEvent): void {
    if (generation !== this.#generation) return;
    this.receivedEvents.push(event);
    if (!this.#ready) {
      this.#buffer.push(event);
      return;
    }
    this.#consume(event);
  }

  #onDisconnect(generation: number): void {
    if (generation !== this.#generation) return;
    this.#generation += 1;
    this.connected = false;
    this.#ready = false;
    this.#unsubscribe = null;
    this.disconnectCount += 1;
  }

  #applySnapshot(snapshot: ConversationSnapshot, _generation: number): void {
    this.contextEpoch = snapshot.contextEpoch;
    this.cursor = snapshot.lastSeq;
    this.messages = [...snapshot.messages];
    this.activeRequestId = snapshot.activeRequest?.requestId ?? null;
    this.partialText = snapshot.activeRequest?.partialText ?? "";
    this.terminalRequestIds.length = 0;
    for (const message of snapshot.messages) {
      if (message.role === "assistant") this.terminalRequestIds.push(message.requestId);
    }
    this.#ready = true;

    const buffered = this.#buffer.splice(0);
    buffered.sort((a, b) => a.seq - b.seq);
    for (const event of buffered) {
      const result = this.#consume(event);
      if (result === "gap") break;
    }
  }

  #consume(event: ConversationEvent): "applied" | "ignored" | "gap" {
    if (event.seq <= this.cursor) return "ignored";
    if (event.seq !== this.cursor + 1) {
      this.#scheduleResync();
      return "gap";
    }
    const currentEpoch = this.contextEpoch;
    if (currentEpoch !== null && event.contextEpoch < currentEpoch) return "ignored";
    if (currentEpoch !== null && event.contextEpoch > currentEpoch) {
      // Only a contiguous context-reset event may advance the epoch; otherwise
      // the view has missed the boundary and must re-sync from a fresh snapshot.
      if (event.type !== "context-reset") {
        this.#scheduleResync();
        return "gap";
      }
    }

    this.cursor = event.seq;
    this.contextEpoch = event.contextEpoch;
    switch (event.type) {
      case "started":
        this.activeRequestId = event.requestId;
        this.partialText = "";
        break;
      case "text-delta":
        if (this.activeRequestId === event.requestId) {
          this.partialText += event.delta;
        }
        break;
      case "completed":
        if (!this.terminalRequestIds.includes(event.requestId)) {
          this.terminalRequestIds.push(event.requestId);
        }
        this.activeRequestId = null;
        this.partialText = "";
        this.lastCompleted = {
          requestId: event.requestId,
          text: event.text,
          usage: event.usage
        };
        if (!this.messages.some((message) => message.id === event.messageId)) {
          this.messages = [
            ...this.messages,
            {
              id: event.messageId,
              requestId: event.requestId,
              role: "assistant",
              content: event.text,
              createdAt: event.at
            }
          ];
        }
        break;
      case "cancelled":
      case "error":
        if (!this.terminalRequestIds.includes(event.requestId)) {
          this.terminalRequestIds.push(event.requestId);
        }
        if (this.activeRequestId === event.requestId) this.activeRequestId = null;
        this.partialText = event.partialText;
        break;
      case "context-reset":
        this.messages = [];
        this.activeRequestId = null;
        this.partialText = "";
        break;
      case "closed":
        break;
    }
    return "applied";
  }

  #scheduleResync(): void {
    if (this.#resyncScheduled) return;
    this.#resyncScheduled = true;
    queueMicrotask(() => {
      this.#resyncScheduled = false;
      this.resyncCount += 1;
      void this.start().catch(() => undefined);
    });
  }
}

export function chatTarget(
  access: ConversationAccess,
  conversationId: string
): ChatTarget {
  return { ...access, conversationId };
}

export interface LocalOfficeFixtureOptions {
  readonly clientMessageDedupeLimit?: number;
  readonly managerOptions?: ManagerHarnessOptions;
}

export interface LocalOfficeFixture {
  readonly harness: ManagerHarness;
  readonly manager: ManagerHarness["manager"];
  readonly provider: ManagerHarness["provider"];
  readonly workspace: ManagerHarness["workspace"];
  readonly access: ConversationAccess;
  readonly conversationId: string;
  readonly target: ChatTarget;
  readonly service: OfficeConversationService;
  readonly port: ManagerChatPort;
}

export function createLocalOfficeFixture(
  options: LocalOfficeFixtureOptions = {}
): LocalOfficeFixture {
  const harness = createManagerHarness(options.managerOptions);
  const access = workspaceAccess("ws-office", "employee-assistant");
  harness.workspace.grant(access);
  const conversation = harness.manager.createConversation(access, {
    role: "assistant",
    title: "Office 会话"
  });
  const conversationId = conversation.conversationId;
  const service = new OfficeConversationService({
    manager: harness.manager,
    ...(options.clientMessageDedupeLimit === undefined
      ? {}
      : { clientMessageDedupeLimit: options.clientMessageDedupeLimit })
  });
  return {
    harness,
    manager: harness.manager,
    provider: harness.provider,
    workspace: harness.workspace,
    access,
    conversationId,
    target: chatTarget(access, conversationId),
    service,
    port: new ManagerChatPort(service)
  };
}

export interface RemoteOfficeFixtureOptions extends LocalOfficeFixtureOptions {
  readonly autoFlush?: boolean;
}

export interface RemoteOfficeFixture extends LocalOfficeFixture {
  readonly server: OfficeConversationServer;
  readonly transport: SimulatedChatTransport;
  readonly remotePort: RemoteOfficeChatPort;
}

export function createRemoteOfficeFixture(
  options: RemoteOfficeFixtureOptions = {}
): RemoteOfficeFixture {
  const local = createLocalOfficeFixture(options);
  const server = new OfficeConversationServer({ service: local.service });
  const transport = new SimulatedChatTransport({
    autoFlush: options.autoFlush ?? true
  });
  server.attach(transport);
  const remotePort = new RemoteOfficeChatPort(transport);
  return { ...local, server, transport, remotePort };
}
