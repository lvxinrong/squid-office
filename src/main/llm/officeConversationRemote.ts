import type {
  ConversationSendReceipt,
  ConversationSnapshot
} from "../../shared/llmConversation";
import { isRecord } from "./conversationUtils";
import {
  invokeChatCallback,
  officeChatError,
  OfficeChatError,
  toOfficeChatError,
  type ChatDisconnectListener,
  type ChatEventListener,
  type ChatPort,
  type ChatSendInput,
  type ChatTarget,
  type OfficeChatErrorInfo
} from "./officeChatPort";
import type { OfficeConversationService } from "./officeConversationService";
import {
  isOfficeChatWireRequest,
  isOfficeChatWireResponse,
  isOfficeChatWireEventMessage,
  isOfficeChatWireServerMessage,
  OFFICE_CHAT_PROTOCOL,
  type OfficeChatWireRequest,
  type OfficeChatWireResponse
} from "./officeConversationTransport";
import type { SimulatedChatTransport } from "./officeConversationTransport";

export interface OfficeConversationServerOptions {
  readonly service: OfficeConversationService;
}

/**
 * 服务端端点。每个连接有独立的订阅表；断开只解除该连接的 manager 订阅，
 * 不销毁会话、不取消正在进行的请求、不清 usage。重连后可重新 subscribe。
 */
export class OfficeConversationServer {
  readonly #service: OfficeConversationService;

  constructor(options: OfficeConversationServerOptions) {
    this.#service = options.service;
  }

  attach(transport: SimulatedChatTransport): void {
    const subscriptions = new Map<string, () => void>();
    const seenSubscribeRpcIds = new Set<string>();

    transport.bindServerHandler((message) => {
      this.#handle(transport, subscriptions, seenSubscribeRpcIds, message);
    });
    transport.onDisconnect(() => {
      for (const unsubscribe of subscriptions.values()) {
        try {
          unsubscribe();
        } catch {
          // Releasing a subscription must never break disconnect cleanup.
        }
      }
      subscriptions.clear();
      seenSubscribeRpcIds.clear();
    });
  }

  #handle(
    transport: SimulatedChatTransport,
    subscriptions: Map<string, () => void>,
    seenSubscribeRpcIds: Set<string>,
    raw: unknown
  ): void {
    if (
      !isRecord(raw) ||
      raw.kind !== "chat-request" ||
      typeof raw.rpcId !== "string" ||
      raw.rpcId.length === 0
    ) {
      return;
    }
    const rpcId = raw.rpcId;
    if (!isOfficeChatWireRequest(raw)) {
      this.#respondError(transport, rpcId, officeChatError("protocol-error").toInfo());
      return;
    }
    try {
      switch (raw.operation) {
        case "snapshot": {
          const snapshot = this.#service.snapshot(raw.target);
          this.#respondSuccess(transport, rpcId, snapshot);
          return;
        }
        case "subscribe": {
          // A duplicate delivery of the same subscribe request must not create
          // a second manager subscription, even after the first was unsubscribed.
          if (seenSubscribeRpcIds.has(rpcId)) {
            this.#respondSuccess(transport, rpcId, null);
            return;
          }
          const unsubscribe = this.#service.subscribe(raw.target, (event) => {
            transport.postFromServer({
              protocol: OFFICE_CHAT_PROTOCOL,
              kind: "chat-event",
              subscriptionId: rpcId,
              event
            });
          });
          subscriptions.set(rpcId, unsubscribe);
          seenSubscribeRpcIds.add(rpcId);
          this.#respondSuccess(transport, rpcId, null);
          return;
        }
        case "send": {
          const receipt = this.#service.send(raw.target, raw.input);
          this.#respondSuccess(transport, rpcId, receipt);
          return;
        }
        case "cancel": {
          this.#service.cancel(raw.target, raw.requestId);
          this.#respondSuccess(transport, rpcId, null);
          return;
        }
        case "unsubscribe": {
          const unsubscribe = subscriptions.get(raw.subscriptionId);
          if (unsubscribe !== undefined) {
            subscriptions.delete(raw.subscriptionId);
            try {
              unsubscribe();
            } catch {
              // The client already dropped the subscription locally.
            }
          }
          return;
        }
      }
    } catch (error) {
      this.#respondError(transport, rpcId, toOfficeChatError(error).toInfo());
    }
  }

  #respondSuccess(
    transport: SimulatedChatTransport,
    rpcId: string,
    result: ConversationSnapshot | ConversationSendReceipt | null
  ): void {
    const response: OfficeChatWireResponse = {
      protocol: OFFICE_CHAT_PROTOCOL,
      kind: "chat-response",
      rpcId,
      ok: true,
      result
    };
    transport.postFromServer(response);
  }

  #respondError(
    transport: SimulatedChatTransport,
    rpcId: string,
    error: OfficeChatErrorInfo
  ): void {
    const response: OfficeChatWireResponse = {
      protocol: OFFICE_CHAT_PROTOCOL,
      kind: "chat-response",
      rpcId,
      ok: false,
      error
    };
    transport.postFromServer(response);
  }
}

type PendingRpcKind = "snapshot" | "subscribe" | "send" | "cancel";

interface PendingRpc {
  readonly kind: PendingRpcKind;
  readonly succeed: (value: unknown) => void;
  readonly fail: (error: OfficeChatError) => void;
}

interface ClientSubscription {
  readonly id: string;
  readonly onEvent: ChatEventListener;
  readonly onDisconnect: ChatDisconnectListener;
  active: boolean;
}

/**
 * 通过本地模拟传输调用 OfficeConversationServer 的远端 ChatPort 适配器。
 * 它维护每条连接的 RPC/订阅表；断开使所有挂起操作按类型失败（send 为
 * outcome-unknown，其他为 connection-lost），通知所有活跃订阅 onDisconnect。
 * 重连后调用方必须重新 subscribe + snapshot，不自动重发/重订阅。
 */
export class RemoteOfficeChatPort implements ChatPort {
  readonly #transport: SimulatedChatTransport;
  #nextRpcSequence = 0;
  readonly #pending = new Map<string, PendingRpc>();
  readonly #subscriptions = new Map<string, ClientSubscription>();

  constructor(transport: SimulatedChatTransport) {
    this.#transport = transport;
    transport.bindClientHandler((message) => {
      this.#handleServerMessage(message);
    });
    transport.onDisconnect(() => {
      this.#handleDisconnect();
    });
  }

  get isConnected(): boolean {
    return this.#transport.isConnected;
  }

  snapshot(target: ChatTarget): Promise<ConversationSnapshot> {
    return this.#request<ConversationSnapshot>("snapshot", (rpcId) => ({
      protocol: OFFICE_CHAT_PROTOCOL,
      kind: "chat-request",
      rpcId,
      operation: "snapshot",
      target
    }));
  }

  subscribe(
    target: ChatTarget,
    onEvent: ChatEventListener,
    onDisconnect: ChatDisconnectListener
  ): Promise<() => void> {
    if (!this.#transport.isConnected) {
      return Promise.reject(officeChatError("connection-lost"));
    }
    const rpcId = this.#newRpcId();
    return new Promise<() => void>((resolve, reject) => {
      this.#pending.set(rpcId, {
        kind: "subscribe",
        succeed: () => {
          const subscription: ClientSubscription = {
            id: rpcId,
            onEvent,
            onDisconnect,
            active: true
          };
          this.#subscriptions.set(rpcId, subscription);
          resolve(() => this.#unsubscribe(subscription));
        },
        fail: reject
      });
      try {
        this.#transport.postFromClient({
          protocol: OFFICE_CHAT_PROTOCOL,
          kind: "chat-request",
          rpcId,
          operation: "subscribe",
          target
        });
      } catch (error) {
        if (this.#pending.get(rpcId)?.kind === "subscribe") this.#pending.delete(rpcId);
        reject(toOfficeChatError(error));
      }
    });
  }

  send(target: ChatTarget, input: ChatSendInput): Promise<ConversationSendReceipt> {
    return this.#request<ConversationSendReceipt>("send", (rpcId) => ({
      protocol: OFFICE_CHAT_PROTOCOL,
      kind: "chat-request",
      rpcId,
      operation: "send",
      target,
      input
    }));
  }

  cancel(target: ChatTarget, requestId: string): Promise<void> {
    return this.#request<void>("cancel", (rpcId) => ({
      protocol: OFFICE_CHAT_PROTOCOL,
      kind: "chat-request",
      rpcId,
      operation: "cancel",
      target,
      requestId
    })).then(() => undefined);
  }

  #request<T>(
    kind: "snapshot" | "send" | "cancel",
    build: (rpcId: string) => OfficeChatWireRequest
  ): Promise<T> {
    if (!this.#transport.isConnected) {
      return Promise.reject(officeChatError("connection-lost"));
    }
    const rpcId = this.#newRpcId();
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(rpcId, {
        kind,
        succeed: (value) => resolve(value as T),
        fail: reject
      });
      try {
        this.#transport.postFromClient(build(rpcId));
      } catch (error) {
        if (this.#pending.get(rpcId)?.kind === kind) this.#pending.delete(rpcId);
        reject(toOfficeChatError(error));
      }
    });
  }

  #unsubscribe(subscription: ClientSubscription): void {
    if (!subscription.active) return;
    subscription.active = false;
    this.#subscriptions.delete(subscription.id);
    if (!this.#transport.isConnected) return;
    try {
      this.#transport.postFromClient({
        protocol: OFFICE_CHAT_PROTOCOL,
        kind: "chat-request",
        rpcId: this.#newRpcId(),
        operation: "unsubscribe",
        subscriptionId: subscription.id
      });
    } catch {
      // The local subscription is already gone; transport loss is reported via
      // onDisconnect and a reconnect will start from a clean server session.
    }
  }

  #newRpcId(): string {
    this.#nextRpcSequence += 1;
    return `office-rpc-${this.#nextRpcSequence}`;
  }

  #handleServerMessage(raw: unknown): void {
    if (!isOfficeChatWireServerMessage(raw)) return;
    if (isOfficeChatWireResponse(raw)) {
      this.#handleResponse(raw);
      return;
    }
    if (isOfficeChatWireEventMessage(raw)) {
      const subscription = this.#subscriptions.get(raw.subscriptionId);
      if (subscription === undefined || !subscription.active) return;
      invokeChatCallback(subscription.onEvent, raw.event);
    }
  }

  #handleResponse(response: OfficeChatWireResponse): void {
    const pending = this.#pending.get(response.rpcId);
    if (pending === undefined) return; // duplicate/late response
    this.#pending.delete(response.rpcId);
    if (response.ok) {
      pending.succeed(response.result);
    } else {
      pending.fail(new OfficeChatError(response.error));
    }
  }

  #handleDisconnect(): void {
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    for (const request of pending) {
      request.fail(
        officeChatError(request.kind === "send" ? "outcome-unknown" : "connection-lost")
      );
    }

    const subscriptions = [...this.#subscriptions.values()];
    this.#subscriptions.clear();
    for (const subscription of subscriptions) {
      if (!subscription.active) continue;
      subscription.active = false;
      invokeChatCallback(subscription.onDisconnect);
    }
  }
}
