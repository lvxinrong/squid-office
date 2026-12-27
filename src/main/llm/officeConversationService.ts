import type {
  ConversationAccess,
  ConversationSendReceipt,
  ConversationSnapshot
} from "../../shared/llmConversation";
import type { ConversationManager } from "./conversationManager";
import {
  officeChatError,
  toOfficeChatError,
  type ChatDisconnectListener,
  type ChatEventListener,
  type ChatPort,
  type ChatSendInput,
  type ChatTarget
} from "./officeChatPort";
import {
  cloneSerializable,
  isChatSendInput,
  isChatTarget,
  isValidClientMessageId
} from "./officeChatUtils";

/** 默认每个会话保留最近 256 次已接受发送的 clientMessageId 去重记录。 */
export const DEFAULT_CLIENT_MESSAGE_DEDUPE_LIMIT = 256;

export interface OfficeConversationServiceOptions {
  readonly manager: ConversationManager;
  readonly clientMessageDedupeLimit?: number;
}

interface ClientMessageRecord {
  readonly content: string;
  readonly receipt: ConversationSendReceipt;
}

interface ClientMessageDedupeState {
  readonly epoch: number;
  readonly records: Map<string, ClientMessageRecord>;
  readonly order: string[];
}

function accessOf(target: ChatTarget): ConversationAccess {
  return { scope: target.scope, employeeId: target.employeeId };
}

/**
 * 服务侧适配层：ConversationManager + 可序列化 ChatPort 语义。
 *
 * - `snapshot` / `send` 会先读取快照确认当前 contextEpoch（read action）；
 *   `send` 每次都在读取去重记录前经 manager 校验 send 授权和目标归属，
 *   接受新发送时仍由 manager.sendMessage 再走完整发送路径；
 * - `clientMessageId` 仅在同一个 conversation 的当前 contextEpoch 内去重；
 *   同号同正文返回同一 receipt（不再次生成），同号不同正文拒绝；
 * - reset 后 contextEpoch 改变，旧上下文的去重记录被清除（新上下文可重新使用同号）；
 * - 去重记录只在内存中，最多保留每个会话最近 N 次已接受发送；不承诺进程重启保留；
 * - 订阅释放只调用 manager 的 unsubscribe，不会关闭/重置/释放会话。
 */
export class OfficeConversationService {
  readonly #manager: ConversationManager;
  readonly #clientMessageDedupeLimit: number;
  readonly #clientMessages = new Map<string, ClientMessageDedupeState>();

  constructor(options: OfficeConversationServiceOptions) {
    this.#manager = options.manager;
    const limit = options.clientMessageDedupeLimit ?? DEFAULT_CLIENT_MESSAGE_DEDUPE_LIMIT;
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new RangeError("clientMessageDedupeLimit 必须是正整数。");
    }
    this.#clientMessageDedupeLimit = limit;
  }

  get clientMessageDedupeLimit(): number {
    return this.#clientMessageDedupeLimit;
  }

  snapshot(target: ChatTarget): ConversationSnapshot {
    try {
      this.#assertTarget(target);
      const snapshot = this.#manager.getConversation(accessOf(target), target.conversationId);
      this.#reconcileDedupeState(target.conversationId, snapshot.contextEpoch);
      return cloneSerializable(snapshot);
    } catch (error) {
      throw toOfficeChatError(error);
    }
  }

  /** 返回只解除这一个 manager 订阅的函数；不会销毁或关闭会话。 */
  subscribe(target: ChatTarget, onEvent: ChatEventListener): () => void {
    try {
      this.#assertTarget(target);
      if (typeof onEvent !== "function") {
        throw officeChatError("invalid-request", "onEvent 必须是函数。");
      }
      const subscription = this.#manager.subscribe(
        accessOf(target),
        target.conversationId,
        onEvent
      );
      return subscription.unsubscribe;
    } catch (error) {
      throw toOfficeChatError(error);
    }
  }

  send(target: ChatTarget, input: ChatSendInput): ConversationSendReceipt {
    try {
      this.#assertTarget(target);
      if (!isChatSendInput(input)) {
        throw officeChatError("invalid-request", "发送内容格式不合法。");
      }
      if (!isValidClientMessageId(input.clientMessageId)) {
        throw officeChatError("invalid-client-message-id");
      }

      const access = accessOf(target);
      // A cached receipt/conflict must not make send authorization observable
      // without permission. This uses the same validator and ownership check
      // as manager.sendMessage, but never generates or emits anything. The
      // read path below only supplies the current contextEpoch.
      this.#manager.assertSendAccess(access, target.conversationId);
      const snapshot = this.#manager.getConversation(access, target.conversationId);
      const state = this.#reconcileDedupeState(target.conversationId, snapshot.contextEpoch);
      const existing = state.records.get(input.clientMessageId);
      if (existing !== undefined) {
        if (existing.content !== input.content) {
          throw officeChatError("client-message-conflict");
        }
        // Touch: keep recently re-confirmed ids inside the bounded horizon.
        this.#touch(state, input.clientMessageId);
        return cloneSerializable(existing.receipt);
      }

      const receipt = this.#manager.sendMessage(access, target.conversationId, {
        content: input.content
      });

      state.records.set(input.clientMessageId, {
        content: input.content,
        receipt: cloneSerializable(receipt)
      });
      state.order.push(input.clientMessageId);
      while (state.order.length > this.#clientMessageDedupeLimit) {
        const evicted = state.order.shift();
        if (evicted !== undefined) state.records.delete(evicted);
      }
      return cloneSerializable(receipt);
    } catch (error) {
      throw toOfficeChatError(error);
    }
  }

  /** 返回 manager.cancelRequest 的结果（该 requestId 当前是否真的在生成）。 */
  cancel(target: ChatTarget, requestId: string): boolean {
    try {
      this.#assertTarget(target);
      if (typeof requestId !== "string" || requestId.length === 0) {
        throw officeChatError("invalid-request", "requestId 不合法。");
      }
      return this.#manager.cancelRequest(accessOf(target), target.conversationId, requestId);
    } catch (error) {
      throw toOfficeChatError(error);
    }
  }

  /** 只清理本服务的 clientMessageId 去重缓存；不改变 manager 的会话。 */
  dispose(): void {
    this.#clientMessages.clear();
  }

  #assertTarget(target: ChatTarget): void {
    if (!isChatTarget(target)) {
      throw officeChatError("invalid-request", "会话目标不合法。");
    }
  }

  #reconcileDedupeState(
    conversationId: string,
    epoch: number
  ): ClientMessageDedupeState {
    const existing = this.#clientMessages.get(conversationId);
    if (existing !== undefined && existing.epoch === epoch) return existing;
    // 同一 target 的新 contextEpoch 会清空旧上下文的缓存：
    // 去重只在同一目标与上下文内有效。
    const state: ClientMessageDedupeState = {
      epoch,
      records: new Map(),
      order: []
    };
    this.#clientMessages.set(conversationId, state);
    return state;
  }

  #touch(state: ClientMessageDedupeState, clientMessageId: string): void {
    const index = state.order.indexOf(clientMessageId);
    if (index < 0) return;
    state.order.splice(index, 1);
    state.order.push(clientMessageId);
  }
}

/**
 * 不经过传输的 ChatPort（用于同进程测试宿主/回归）。onDisconnect 永远不会
 * 被本适配器调用；断开/重连语义只在远端适配器存在。
 */
export class ManagerChatPort implements ChatPort {
  readonly #service: OfficeConversationService;

  constructor(service: OfficeConversationService) {
    this.#service = service;
  }

  async snapshot(target: ChatTarget): Promise<ConversationSnapshot> {
    try {
      return this.#service.snapshot(target);
    } catch (error) {
      throw toOfficeChatError(error);
    }
  }

  async subscribe(
    target: ChatTarget,
    onEvent: ChatEventListener,
    _onDisconnect: ChatDisconnectListener
  ): Promise<() => void> {
    try {
      return this.#service.subscribe(target, onEvent);
    } catch (error) {
      throw toOfficeChatError(error);
    }
  }

  async send(target: ChatTarget, input: ChatSendInput): Promise<ConversationSendReceipt> {
    try {
      return this.#service.send(target, input);
    } catch (error) {
      throw toOfficeChatError(error);
    }
  }

  async cancel(target: ChatTarget, requestId: string): Promise<void> {
    try {
      this.#service.cancel(target, requestId);
    } catch (error) {
      throw toOfficeChatError(error);
    }
  }
}
