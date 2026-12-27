import type { ConversationEvent, ConversationSnapshot } from "../../../shared/llmConversation";
import {
  PREVIEW_EMPLOYEES,
  PREVIEW_WORKSPACES,
  conversationIdOf,
  targetOf,
  type ConversationTarget,
  type PreviewWorkspace,
  type ResettableChatPort
} from "./chatPort";
import { FakeChatPort } from "./fakeChatPort";

export type PreviewMessageState = "completed" | "partial" | "failed" | "cancelled";
export type PreviewConnection = "online" | "offline" | "reconnecting";

export interface PreviewMessage {
  readonly id: string;
  readonly role: "director" | "assistant" | "receipt";
  readonly body: string;
  readonly state: PreviewMessageState;
  readonly requestId: string | null;
  readonly createdAt: number;
  readonly sourceIds: readonly string[];
}

export interface SourceNote {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly kind: "simulation" | "receipt";
}

export interface ActiveRequest {
  readonly requestId: string;
  readonly assistantMessageId: string;
  readonly partialText: string;
}

export interface PreviewThread {
  readonly conversationId: string;
  readonly workspaceId: string;
  readonly employeeId: string;
  readonly messages: readonly PreviewMessage[];
  readonly activeRequest: ActiveRequest | null;
  readonly contextEpoch: number;
  readonly lastSeq: number;
  readonly draft: string;
  readonly unreadCount: number;
  readonly scrollTop: number;
  readonly readingHistory: boolean;
  readonly composing: boolean;
  readonly connection: PreviewConnection;
  readonly failure: string | null;
  readonly sources: Readonly<Record<string, SourceNote>>;
}

export interface PreviewSnapshot {
  readonly workspaces: readonly PreviewWorkspace[];
  readonly activeWorkspaceId: string;
  readonly activeEmployeeId: string;
  readonly activeConversationId: string;
  readonly activeThread: PreviewThread;
  readonly threads: Readonly<Record<string, PreviewThread>>;
  readonly activeRequestCount: number;
}

export interface ConversationStoreOptions {
  readonly port?: ResettableChatPort;
  readonly now?: () => number;
}

interface OutgoingMessage {
  readonly clientMessageId: string;
  readonly contextEpoch: number;
  readonly target: ConversationTarget;
}

function createClientMessageId(): string {
  return `client-${globalThis.crypto.randomUUID()}`;
}

function isTransportFailure(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { readonly code?: unknown }).code;
  return code === "connection-lost" || code === "outcome-unknown" || code === "network-error";
}

export class ConversationStore {
  private readonly port: ResettableChatPort;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribes = new Map<string, () => void>();
  private readonly subscriptionVersions = new Map<string, number>();
  private readonly pendingSubscriptions = new Map<string, number>();
  private readonly refreshVersions = new Map<string, number>();
  private readonly bufferedEvents = new Map<string, ConversationEvent[]>();
  private readonly outgoing = new Map<string, OutgoingMessage>();
  private readonly knownContexts = new Set<string>();
  private snapshot: PreviewSnapshot;
  private disposed = false;

  constructor(options: ConversationStoreOptions = {}) {
    this.port = options.port ?? new FakeChatPort();
    this.now = options.now ?? Date.now;
    const threads: Record<string, PreviewThread> = {};
    for (const workspace of PREVIEW_WORKSPACES) {
      for (const employee of PREVIEW_EMPLOYEES) {
        const conversationId = conversationIdOf(workspace.id, employee.id);
        threads[conversationId] = {
          conversationId,
          workspaceId: workspace.id,
          employeeId: employee.id,
          messages: employee.id === "assistant"
            ? [{
                id: `welcome-${conversationId}`,
                role: "assistant",
                body: "你好，我是知墨。可以用自然语言讨论项目；这里的内容全部是离线模拟。",
                state: "completed",
                requestId: null,
                createdAt: this.now(),
                sourceIds: []
              }]
            : [],
          activeRequest: null,
          contextEpoch: 0,
          lastSeq: 0,
          draft: "",
          unreadCount: 0,
          scrollTop: 0,
          readingHistory: false,
          composing: false,
          connection: "online",
          failure: null,
          sources: {}
        };
      }
    }
    const activeConversationId = conversationIdOf("lab-a", "assistant");
    this.snapshot = {
      workspaces: PREVIEW_WORKSPACES,
      activeWorkspaceId: "lab-a",
      activeEmployeeId: "assistant",
      activeConversationId,
      activeThread: threads[activeConversationId]!,
      threads,
      activeRequestCount: 0
    };
  }

  getSnapshot = (): PreviewSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(patch: Partial<PreviewSnapshot>): void {
    if (this.disposed) return;
    const nextSnapshot = { ...this.snapshot, ...patch };
    this.snapshot = {
      ...nextSnapshot,
      activeRequestCount: Object.values(nextSnapshot.threads).filter(
        (thread) => thread.activeRequest !== null
      ).length
    };
    for (const listener of [...this.listeners]) listener();
  }

  private updateThread(conversationId: string, patch: Partial<PreviewThread>): void {
    const current = this.snapshot.threads[conversationId];
    if (!current) return;
    const thread = { ...current, ...patch };
    this.publish({
      threads: { ...this.snapshot.threads, [conversationId]: thread },
      ...(this.snapshot.activeConversationId === conversationId ? { activeThread: thread } : {})
    });
  }

  private target(conversationId: string): ConversationTarget {
    const thread = this.snapshot.threads[conversationId];
    if (!thread) throw new Error("unknown-conversation");
    return targetOf(thread.workspaceId, thread.employeeId, conversationId);
  }

  private matchesTarget(conversationId: string, target: ConversationTarget): boolean {
    const thread = this.snapshot.threads[conversationId];
    if (!thread || target.conversationId !== conversationId || target.employeeId !== thread.employeeId) {
      return false;
    }
    return target.scope.kind === "workspace" && target.scope.workspaceId === thread.workspaceId;
  }

  private nextVersion(versions: Map<string, number>, conversationId: string): number {
    const version = (versions.get(conversationId) ?? 0) + 1;
    versions.set(conversationId, version);
    return version;
  }

  private isCurrentSubscription(
    conversationId: string,
    target: ConversationTarget,
    version: number
  ): boolean {
    return !this.disposed &&
      this.subscriptionVersions.get(conversationId) === version &&
      this.matchesTarget(conversationId, target);
  }

  async initialize(): Promise<void> {
    for (const conversationId of Object.keys(this.snapshot.threads)) {
      await this.subscribeThread(conversationId);
    }
  }

  private async subscribeThread(
    conversationId: string,
    force = false,
    version = this.nextVersion(this.subscriptionVersions, conversationId)
  ): Promise<void> {
    if (this.disposed) return;
    if (!force && (this.unsubscribes.has(conversationId) || this.pendingSubscriptions.has(conversationId))) {
      return;
    }
    const target = this.target(conversationId);
    this.pendingSubscriptions.set(conversationId, version);
    try {
      const unsubscribe = await this.port.subscribe(
        target,
        (event) => {
          if (this.isCurrentSubscription(conversationId, target, version)) {
            this.applyEvent(conversationId, event);
          }
        },
        () => {
          if (this.isCurrentSubscription(conversationId, target, version)) {
            this.onDisconnect(conversationId);
          }
        }
      );
      if (!this.isCurrentSubscription(conversationId, target, version)) {
        unsubscribe();
        return;
      }
      this.unsubscribes.set(conversationId, unsubscribe);
      await this.refreshThread(conversationId);
    } finally {
      if (this.pendingSubscriptions.get(conversationId) === version) {
        this.pendingSubscriptions.delete(conversationId);
      }
    }
  }

  private async refreshThread(conversationId: string): Promise<void> {
    if (this.disposed) return;
    const target = this.target(conversationId);
    const version = this.nextVersion(this.refreshVersions, conversationId);
    try {
      const snapshot = await this.port.snapshot(target);
      if (
        this.disposed ||
        this.refreshVersions.get(conversationId) !== version ||
        !this.matchesTarget(conversationId, target)
      ) return;
      this.reconcileSnapshot(conversationId, snapshot);
    } catch {
      if (
        this.disposed ||
        this.refreshVersions.get(conversationId) !== version ||
        !this.matchesTarget(conversationId, target)
      ) return;
      this.updateThread(conversationId, {
        connection: "offline",
        failure: "会话同步失败，请稍后重试。"
      });
    }
  }

  private reconcileSnapshot(conversationId: string, snapshot: ConversationSnapshot): void {
    const thread = this.snapshot.threads[conversationId];
    if (!thread || snapshot.conversationId !== conversationId) return;
    const knownContext = this.knownContexts.has(conversationId);
    if (knownContext && snapshot.contextEpoch < thread.contextEpoch) return;
    if (knownContext && snapshot.contextEpoch === thread.contextEpoch && snapshot.lastSeq < thread.lastSeq) return;
    const contextChanged = !knownContext || snapshot.contextEpoch > thread.contextEpoch;
    const previousById = new Map(thread.messages.map((message) => [message.id, message]));
    const messages: PreviewMessage[] = snapshot.messages.map((message) => ({
      id: message.id,
      role: message.role === "user" ? "director" : "assistant",
      body: message.content,
      state: "completed",
      requestId: previousById.has(message.id)
        ? previousById.get(message.id)?.requestId ?? null
        : message.requestId,
      createdAt: message.createdAt,
      sourceIds: contextChanged ? [] : previousById.get(message.id)?.sourceIds ?? []
    }));
    if (snapshot.activeRequest) {
      const active = snapshot.activeRequest;
      const existing = messages.find((message) => message.id === active.assistantMessageId);
      if (existing) {
        Object.assign(existing, { body: active.partialText, state: "partial", requestId: active.requestId });
      } else {
        messages.push({
          id: active.assistantMessageId,
          role: "assistant",
          body: active.partialText,
          state: "partial",
          requestId: active.requestId,
          createdAt: active.startedAt,
          sourceIds: []
        });
      }
    }
    this.updateThread(conversationId, {
      messages,
      activeRequest: snapshot.activeRequest
        ? {
            requestId: snapshot.activeRequest.requestId,
            assistantMessageId: snapshot.activeRequest.assistantMessageId,
            partialText: snapshot.activeRequest.partialText
          }
        : null,
      contextEpoch: snapshot.contextEpoch,
      lastSeq: snapshot.lastSeq,
      connection: snapshot.status === "closed" ? "offline" : "online",
      failure: null,
      sources: contextChanged ? {} : thread.sources,
      unreadCount: contextChanged ? 0 : thread.unreadCount,
      scrollTop: contextChanged ? 0 : thread.scrollTop,
      readingHistory: contextChanged ? false : thread.readingHistory
    });
    this.knownContexts.add(conversationId);
    this.drainBufferedEvents(conversationId);
  }

  private bufferEvent(conversationId: string, event: ConversationEvent): void {
    const buffered = this.bufferedEvents.get(conversationId) ?? [];
    if (!buffered.some((item) => item.contextEpoch === event.contextEpoch && item.seq === event.seq)) {
      buffered.push(event);
      buffered.sort((left, right) => left.contextEpoch - right.contextEpoch || left.seq - right.seq);
    }
    this.bufferedEvents.set(conversationId, buffered);
  }

  private drainBufferedEvents(conversationId: string): void {
    const buffered = this.bufferedEvents.get(conversationId);
    if (!buffered) return;
    while (buffered.length > 0) {
      const thread = this.snapshot.threads[conversationId];
      if (!thread) break;
      for (let index = buffered.length - 1; index >= 0; index -= 1) {
        const event = buffered[index];
        if (event && (event.contextEpoch < thread.contextEpoch ||
          (event.contextEpoch === thread.contextEpoch && event.seq <= thread.lastSeq))) {
          buffered.splice(index, 1);
        }
      }
      const nextIndex = buffered.findIndex((event) =>
        event.contextEpoch === thread.contextEpoch && event.seq === thread.lastSeq + 1
      );
      if (nextIndex < 0) break;
      const [event] = buffered.splice(nextIndex, 1);
      if (event) this.applyEvent(conversationId, event);
    }
    if (buffered.length === 0) this.bufferedEvents.delete(conversationId);
  }

  selectWorkspace(workspaceId: string): void {
    const activeConversationId = conversationIdOf(workspaceId, this.snapshot.activeEmployeeId);
    if (!this.snapshot.threads[activeConversationId]) return;
    this.publish({
      activeWorkspaceId: workspaceId,
      activeConversationId,
      activeThread: this.snapshot.threads[activeConversationId]
    });
  }

  selectEmployee(employeeId: string): void {
    const activeConversationId = conversationIdOf(this.snapshot.activeWorkspaceId, employeeId);
    if (!this.snapshot.threads[activeConversationId]) return;
    this.publish({
      activeEmployeeId: employeeId,
      activeConversationId,
      activeThread: this.snapshot.threads[activeConversationId]
    });
  }

  setDraft(text: string): void {
    this.updateThread(this.snapshot.activeConversationId, { draft: text });
  }

  setComposing(composing: boolean): void {
    this.updateThread(this.snapshot.activeConversationId, { composing });
  }

  onScroll(scrollTop: number, scrollHeight: number, clientHeight: number): void {
    const thread = this.snapshot.activeThread;
    const readingHistory = scrollHeight - scrollTop - clientHeight > 24;
    this.updateThread(thread.conversationId, {
      scrollTop,
      readingHistory,
      unreadCount: readingHistory ? thread.unreadCount : 0
    });
  }

  scrollToLatest(): void {
    this.updateThread(this.snapshot.activeConversationId, {
      scrollTop: Number.MAX_SAFE_INTEGER,
      readingHistory: false,
      unreadCount: 0
    });
  }

  async sendMessage(text: string): Promise<boolean> {
    const thread = this.snapshot.activeThread;
    const body = text.trim();
    const conversationId = thread.conversationId;
    if (!body || thread.composing || thread.activeRequest || this.outgoing.has(conversationId) || this.disposed) {
      return false;
    }
    const target = this.target(conversationId);
    const contextEpoch = thread.contextEpoch;
    const clientMessageId = createClientMessageId();
    const outgoing: OutgoingMessage = { clientMessageId, contextEpoch, target };
    this.outgoing.set(conversationId, outgoing);
    const userMessage: PreviewMessage = {
      id: clientMessageId,
      role: "director",
      body,
      state: "completed",
      requestId: null,
      createdAt: this.now(),
      sourceIds: []
    };
    this.updateThread(conversationId, {
      messages: [...thread.messages, userMessage],
      draft: "",
      failure: null
    });
    const isCurrent = () => {
      const current = this.snapshot.threads[conversationId];
      return !this.disposed && current?.contextEpoch === contextEpoch &&
        this.matchesTarget(conversationId, target);
    };
    try {
      const receipt = await this.port.send(target, { clientMessageId, content: body });
      if (isCurrent() && receipt.conversationId === conversationId && receipt.contextEpoch === contextEpoch) {
        this.updateThread(conversationId, {
          messages: this.snapshot.threads[conversationId]?.messages.map((message) =>
            message.id === clientMessageId || message.id === receipt.userMessageId
              ? { ...message, id: receipt.userMessageId, requestId: receipt.requestId }
              : message
          )
        });
      }
      return true;
    } catch (error) {
      if (isCurrent()) {
        const message = error instanceof Error ? error.message : "发送失败，请稍后重试。";
        this.updateThread(conversationId, {
          connection: isTransportFailure(error) ? "offline" : thread.connection,
          failure: message
        });
      }
      return false;
    } finally {
      if (this.outgoing.get(conversationId) === outgoing) this.outgoing.delete(conversationId);
    }
  }

  async cancelGeneration(): Promise<void> {
    const active = this.snapshot.activeThread.activeRequest;
    if (!active) return;
    await this.port.cancel(this.target(this.snapshot.activeConversationId), active.requestId);
  }

  async resetConversation(): Promise<void> {
    const conversationId = this.snapshot.activeConversationId;
    const target = this.target(conversationId);
    await this.port.reset(target);
    if (this.disposed || !this.matchesTarget(conversationId, target)) return;
    await this.refreshThread(conversationId);
  }

  async reconnect(): Promise<void> {
    const thread = this.snapshot.activeThread;
    const conversationId = thread.conversationId;
    if (thread.connection !== "offline") return;
    this.updateThread(conversationId, { connection: "reconnecting", failure: null });
    const version = this.nextVersion(this.subscriptionVersions, conversationId);
    this.nextVersion(this.refreshVersions, conversationId);
    this.unsubscribes.get(conversationId)?.();
    this.unsubscribes.delete(conversationId);
    try {
      await this.subscribeThread(conversationId, true, version);
    } catch {
      if (!this.disposed && this.subscriptionVersions.get(conversationId) === version) {
        this.updateThread(conversationId, {
          connection: "offline",
          failure: "连接尚未恢复，请稍后重试。"
        });
      }
      return;
    }
    if (!this.disposed && this.subscriptionVersions.get(conversationId) === version &&
      this.snapshot.threads[conversationId]?.connection === "reconnecting") {
      this.updateThread(conversationId, { connection: "online", failure: null });
    }
  }

  simulateDisconnect(): void {
    const port = this.port as ResettableChatPort & {
      simulateDisconnect?: (target: ConversationTarget) => void;
    };
    port.simulateDisconnect?.(this.target(this.snapshot.activeConversationId));
  }

  private onDisconnect(conversationId: string): void {
    this.updateThread(conversationId, {
      connection: "offline",
      failure: "网络连接暂时中断。可以从当前片段恢复，不会自动重发。"
    });
  }

  private applyEvent(conversationId: string, event: ConversationEvent): void {
    if (this.disposed) return;
    const thread = this.snapshot.threads[conversationId];
    if (!thread || event.conversationId !== conversationId) return;
    if (!this.knownContexts.has(conversationId)) {
      this.bufferEvent(conversationId, event);
      return;
    }
    if (event.contextEpoch < thread.contextEpoch) return;
    if (event.type === "context-reset") {
      if (event.contextEpoch === thread.contextEpoch && event.seq <= thread.lastSeq) return;
      this.outgoing.delete(conversationId);
      this.bufferedEvents.delete(conversationId);
      const welcome = thread.employeeId === "assistant"
        ? [{
            id: `welcome-${conversationId}`,
            role: "assistant" as const,
            body: "你好，我是知墨。可以用自然语言讨论项目；这里的内容全部是离线模拟。",
            state: "completed" as const,
            requestId: null,
            createdAt: this.now(),
            sourceIds: []
          }]
        : [];
      this.updateThread(conversationId, {
        messages: welcome,
        activeRequest: null,
        contextEpoch: event.contextEpoch,
        lastSeq: event.seq,
        unreadCount: 0,
        scrollTop: 0,
        readingHistory: false,
        failure: null,
        connection: "online",
        sources: {}
      });
      void this.refreshThread(conversationId);
      return;
    }
    if (event.contextEpoch > thread.contextEpoch) {
      this.bufferEvent(conversationId, event);
      void this.refreshThread(conversationId);
      return;
    }
    if (event.seq <= thread.lastSeq) return;
    if (event.seq > thread.lastSeq + 1) {
      this.bufferEvent(conversationId, event);
      void this.refreshThread(conversationId);
      return;
    }
    const activeThread = this.snapshot.activeConversationId === conversationId;
    const unreadCount = activeThread && !thread.readingHistory
      ? 0
      : thread.unreadCount + 1;
    const lastSeq = Math.max(thread.lastSeq, event.seq);

    switch (event.type) {
      case "started": {
        const assistantExists = thread.messages.some(
          (message) => message.id === event.assistantMessageId
        );
        const assistant: PreviewMessage = {
          id: event.assistantMessageId,
          role: "assistant",
          body: "",
          state: "partial",
          requestId: event.requestId,
          createdAt: event.at,
          sourceIds: []
        };
        const outgoing = this.outgoing.get(conversationId);
        const messages = thread.messages.map((message) =>
          message.role === "director" &&
          (message.id === event.userMessageId ||
            (outgoing?.contextEpoch === thread.contextEpoch && message.id === outgoing.clientMessageId))
            ? { ...message, id: event.userMessageId, requestId: event.requestId }
            : message
        );
        this.updateThread(conversationId, {
          messages: assistantExists ? messages : [...messages, assistant],
          activeRequest: {
            requestId: event.requestId,
            assistantMessageId: event.assistantMessageId,
            partialText: ""
          },
          lastSeq
        });
        break;
      }
      case "text-delta": {
        const active = thread.activeRequest;
        if (!active || active.requestId !== event.requestId) return;
        const partialText = active.partialText + event.delta;
        this.updateThread(conversationId, {
          activeRequest: { ...active, partialText },
          messages: thread.messages.map((message) =>
            message.id === active.assistantMessageId
              ? { ...message, body: partialText }
              : message
          ),
          unreadCount,
          lastSeq
        });
        break;
      }
      case "completed": {
        const active = thread.activeRequest;
        if (!active || active.requestId !== event.requestId || active.assistantMessageId !== event.messageId) return;
        const completed: PreviewMessage = {
          id: event.messageId,
          role: "assistant",
          body: event.text,
          state: "completed",
          requestId: event.requestId,
          createdAt: event.at,
          sourceIds: [`reference-${event.requestId}`]
        };
        const receiptId = `receipt-${event.requestId}`;
        const receipt: PreviewMessage = {
          id: receiptId,
          role: "receipt",
          body: "任务回执：本次离线请求已完成，未派工。",
          state: "completed",
          requestId: event.requestId,
          createdAt: this.now(),
          sourceIds: [receiptId]
        };
        const sources = {
          ...thread.sources,
          [`reference-${event.requestId}`]: {
            id: `reference-${event.requestId}`,
            title: "模拟资料 · 离线参考",
            body: "这段资料来自离线剧本，用于只读引用演示，不具备任何授权效力。",
            kind: "simulation" as const
          },
          [receiptId]: {
            id: receiptId,
            title: "模拟任务回执",
            body: "本次离线请求已完成，未派工。",
            kind: "receipt" as const
          }
        };
        this.updateThread(conversationId, {
          messages: [
            ...thread.messages.filter((message) => message.id !== event.messageId),
            completed,
            ...(thread.messages.some((message) => message.id === receiptId) ? [] : [receipt])
          ],
          activeRequest: null,
          unreadCount,
          lastSeq,
          sources
        });
        break;
      }
      case "cancelled": {
        const active = thread.activeRequest;
        if (!active || active.requestId !== event.requestId) return;
        this.updateThread(conversationId, {
          messages: thread.messages.map((message) =>
            message.role === "assistant" && message.id === active.assistantMessageId
              ? { ...message, state: "cancelled", body: event.partialText }
              : message
          ),
          activeRequest: null,
          lastSeq
        });
        break;
      }
      case "error": {
        const active = thread.activeRequest;
        if (!active || active.requestId !== event.requestId) return;
        const offline = event.error.code === "network-error";
        this.updateThread(conversationId, {
          messages: thread.messages.map((message) =>
            message.role === "assistant" && message.id === active.assistantMessageId
              ? { ...message, state: "failed", body: event.partialText }
              : message
          ),
          activeRequest: null,
          connection: offline ? "offline" : thread.connection,
          failure: event.error.message,
          lastSeq
        });
        break;
      }
      case "closed": {
        this.updateThread(conversationId, { activeRequest: null, connection: "offline", lastSeq });
        break;
      }
    }
    this.drainBufferedEvents(conversationId);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsubscribe of this.unsubscribes.values()) unsubscribe();
    this.unsubscribes.clear();
    this.subscriptionVersions.clear();
    this.pendingSubscriptions.clear();
    this.refreshVersions.clear();
    this.bufferedEvents.clear();
    this.outgoing.clear();
    this.knownContexts.clear();
    this.port.dispose();
    this.listeners.clear();
  }
}
