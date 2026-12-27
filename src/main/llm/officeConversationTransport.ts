import type {
  ConversationEvent,
  ConversationSendReceipt,
  ConversationSnapshot
} from "../../shared/llmConversation";
import { isRecord } from "./conversationUtils";
import {
  isOfficeChatErrorInfo,
  type ChatSendInput,
  type ChatTarget,
  type OfficeChatErrorInfo
} from "./officeChatPort";
import { isChatSendInput, isChatTarget } from "./officeChatUtils";

/** 固定协议版本；未知版本必须作为安全协议错误处理。 */
export const OFFICE_CHAT_PROTOCOL = "office-chat-v1" as const;

interface OfficeChatWireRequestBase {
  readonly protocol: typeof OFFICE_CHAT_PROTOCOL;
  readonly kind: "chat-request";
  /** 传输层本次 RPC 的关联号；与 conversation 的 requestId 不同。 */
  readonly rpcId: string;
}

export type OfficeChatWireRequest =
  | (OfficeChatWireRequestBase & {
      readonly operation: "snapshot";
      readonly target: ChatTarget;
    })
  | (OfficeChatWireRequestBase & {
      readonly operation: "subscribe";
      readonly target: ChatTarget;
    })
  | (OfficeChatWireRequestBase & {
      readonly operation: "send";
      readonly target: ChatTarget;
      readonly input: ChatSendInput;
    })
  | (OfficeChatWireRequestBase & {
      readonly operation: "cancel";
      readonly target: ChatTarget;
      readonly requestId: string;
    })
  | (OfficeChatWireRequestBase & {
      readonly operation: "unsubscribe";
      readonly subscriptionId: string;
    });

export type OfficeChatWireResult = ConversationSnapshot | ConversationSendReceipt | null;

export type OfficeChatWireResponse =
  | {
      readonly protocol: typeof OFFICE_CHAT_PROTOCOL;
      readonly kind: "chat-response";
      readonly rpcId: string;
      readonly ok: true;
      readonly result: OfficeChatWireResult;
    }
  | {
      readonly protocol: typeof OFFICE_CHAT_PROTOCOL;
      readonly kind: "chat-response";
      readonly rpcId: string;
      readonly ok: false;
      readonly error: OfficeChatErrorInfo;
    };

export interface OfficeChatWireEventMessage {
  readonly protocol: typeof OFFICE_CHAT_PROTOCOL;
  readonly kind: "chat-event";
  readonly subscriptionId: string;
  readonly event: ConversationEvent;
}

export type OfficeChatWireServerMessage = OfficeChatWireResponse | OfficeChatWireEventMessage;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export function isOfficeChatWireRequest(value: unknown): value is OfficeChatWireRequest {
  if (!isRecord(value) || value.protocol !== OFFICE_CHAT_PROTOCOL) return false;
  if (value.kind !== "chat-request" || !isNonEmptyString(value.rpcId)) return false;
  switch (value.operation) {
    case "snapshot":
    case "subscribe":
      return isChatTarget(value.target);
    case "send":
      return isChatTarget(value.target) && isChatSendInput(value.input);
    case "cancel":
      return isChatTarget(value.target) && isNonEmptyString(value.requestId);
    case "unsubscribe":
      return isNonEmptyString(value.subscriptionId);
    default:
      return false;
  }
}

export function isOfficeChatWireResponse(value: unknown): value is OfficeChatWireResponse {
  if (
    !isRecord(value) ||
    value.protocol !== OFFICE_CHAT_PROTOCOL ||
    value.kind !== "chat-response" ||
    !isNonEmptyString(value.rpcId) ||
    typeof value.ok !== "boolean"
  ) {
    return false;
  }
  if (value.ok) return "result" in value;
  return isOfficeChatErrorInfo(value.error);
}

export function isOfficeChatWireEventMessage(
  value: unknown
): value is OfficeChatWireEventMessage {
  return (
    isRecord(value) &&
    value.protocol === OFFICE_CHAT_PROTOCOL &&
    value.kind === "chat-event" &&
    isNonEmptyString(value.subscriptionId) &&
    isRecord(value.event) &&
    typeof value.event.type === "string"
  );
}

export function isOfficeChatWireServerMessage(
  value: unknown
): value is OfficeChatWireServerMessage {
  return isOfficeChatWireResponse(value) || isOfficeChatWireEventMessage(value);
}

export type OfficeChatDirection = "client-to-server" | "server-to-client";

export interface SimulatedChatTransportOptions {
  /** 默认 true：post 时立即排空队列；false 时由测试用 flush/flushNext 驱动。 */
  readonly autoFlush?: boolean;
}

interface QueuedTransportMessage {
  readonly direction: OfficeChatDirection;
  readonly message: OfficeChatWireRequest | OfficeChatWireServerMessage;
}

/**
 * 可控的本地模拟传输。它只传递经 structuredClone 深拷贝的结构化消息，
 * 不向对端暴露对象引用；支持手动延迟、逐条投递、丢弃、重复投递、断开与重连。
 * 断开时清空队列并通知已注册的断开监听者；重连不会重放旧队列。
 */
export class SimulatedChatTransport {
  #serverHandler: ((message: OfficeChatWireRequest) => void) | null = null;
  #clientHandler: ((message: OfficeChatWireServerMessage) => void) | null = null;
  readonly #disconnectListeners = new Set<() => void>();
  #queue: QueuedTransportMessage[] = [];
  #connected = true;
  #flushing = false;
  #autoFlush: boolean;

  constructor(options: SimulatedChatTransportOptions = {}) {
    this.#autoFlush = options.autoFlush ?? true;
  }

  get isConnected(): boolean {
    return this.#connected;
  }

  get autoFlush(): boolean {
    return this.#autoFlush;
  }

  setAutoFlush(enabled: boolean): void {
    this.#autoFlush = enabled;
    if (enabled) this.flush();
  }

  bindServerHandler(handler: (message: OfficeChatWireRequest) => void): void {
    this.#serverHandler = handler;
  }

  bindClientHandler(handler: (message: OfficeChatWireServerMessage) => void): void {
    this.#clientHandler = handler;
  }

  onDisconnect(listener: () => void): () => void {
    this.#disconnectListeners.add(listener);
    return () => {
      this.#disconnectListeners.delete(listener);
    };
  }

  postFromClient(message: OfficeChatWireRequest): void {
    this.#enqueue("client-to-server", message);
  }

  postFromServer(message: OfficeChatWireServerMessage): void {
    this.#enqueue("server-to-client", message);
  }

  get pendingClientToServerCount(): number {
    return this.#queue.reduce(
      (count, item) => count + (item.direction === "client-to-server" ? 1 : 0),
      0
    );
  }

  get pendingServerToClientCount(): number {
    return this.#queue.reduce(
      (count, item) => count + (item.direction === "server-to-client" ? 1 : 0),
      0
    );
  }

  get pendingCount(): number {
    return this.#queue.length;
  }

  /** 排空当前队列；期间处理器新入队的消息也会一并投递（有硬性步数上限）。 */
  flush(): void {
    if (this.#flushing) return;
    this.#flushing = true;
    try {
      let delivered = 0;
      while (this.#queue.length > 0) {
        if (delivered >= 10_000) {
          throw new Error("SimulatedChatTransport flush 超过安全步数上限");
        }
        const item = this.#queue.shift();
        if (item === undefined) break;
        delivered += 1;
        this.#deliver(item);
      }
    } finally {
      this.#flushing = false;
    }
  }

  /** 投递指定方向上最早的一条消息；用于模拟延迟/交错。 */
  flushNext(direction: OfficeChatDirection): boolean {
    const index = this.#queue.findIndex((item) => item.direction === direction);
    if (index < 0) return false;
    const [item] = this.#queue.splice(index, 1);
    if (item === undefined) return false;
    const wasFlushing = this.#flushing;
    this.#flushing = true;
    try {
      this.#deliver(item);
    } finally {
      this.#flushing = wasFlushing;
    }
    return true;
  }

  /** 丢弃指定方向上的下一条消息（例如丢失一次发送回执）。 */
  dropNext(direction: OfficeChatDirection): boolean {
    const index = this.#queue.findIndex((item) => item.direction === direction);
    if (index < 0) return false;
    this.#queue.splice(index, 1);
    return true;
  }

  /** 让指定方向的下一条消息在队列中被投递两次。 */
  duplicateNext(direction: OfficeChatDirection): boolean {
    const index = this.#queue.findIndex((item) => item.direction === direction);
    if (index < 0) return false;
    const item = this.#queue[index];
    if (item === undefined) return false;
    this.#queue.splice(index + 1, 0, {
      direction: item.direction,
      message: structuredClone(item.message)
    });
    return true;
  }

  disconnect(): void {
    if (!this.#connected) return;
    this.#connected = false;
    this.#queue = [];
    for (const listener of [...this.#disconnectListeners]) {
      try {
        listener();
      } catch {
        // Disconnect callbacks are isolated just like regular event listeners.
      }
    }
  }

  /** 重新打开同一对端点；不会重放断开期间丢弃的队列或旧订阅。 */
  reconnect(): void {
    if (this.#connected) return;
    this.#connected = true;
  }

  #enqueue(
    direction: OfficeChatDirection,
    message: OfficeChatWireRequest | OfficeChatWireServerMessage
  ): void {
    if (!this.#connected) return;
    this.#queue.push({ direction, message: structuredClone(message) });
    if (this.#autoFlush) this.flush();
  }

  #deliver(item: QueuedTransportMessage): void {
    const message = structuredClone(item.message);
    if (item.direction === "client-to-server") {
      if (this.#serverHandler === null) {
        throw new Error("SimulatedChatTransport 尚未绑定服务端处理器");
      }
      this.#serverHandler(message as OfficeChatWireRequest);
      return;
    }
    if (this.#clientHandler === null) {
      throw new Error("SimulatedChatTransport 尚未绑定客户端处理器");
    }
    this.#clientHandler(message as OfficeChatWireServerMessage);
  }
}
