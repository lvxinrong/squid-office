import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeChatPort, LONG_MARKDOWN } from "../fakeChatPort";
import { parseMarkdown } from "../markdown";
import { ConversationStore } from "../store";
import { conversationIdOf, targetOf } from "../chatPort";
import type { ConversationTarget, ResettableChatPort } from "../chatPort";
import type { ConversationEvent, ConversationSendReceipt } from "../../../../shared/llmConversation";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, timeout = 700): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error("等待条件超时");
    await delay(5);
  }
}

async function makeStore(port: ResettableChatPort = new FakeChatPort(1)) {
  const store = new ConversationStore({ port, now: () => 1_000 });
  await store.initialize();
  return store;
}

function thread(store: ConversationStore, workspace = "lab-a", employee = "assistant") {
  const id = conversationIdOf(workspace, employee);
  const value = store.getSnapshot().threads[id];
  assert.ok(value, id);
  return value;
}

test("初始只有知墨主动欢迎，其他员工保持空会话", async () => {
  const store = await makeStore();
  assert.equal(thread(store).messages.length, 1);
  assert.equal(thread(store, "lab-a", "researcher").messages.length, 0);
  assert.equal(thread(store, "lab-b", "reviewer").messages.length, 0);
  store.dispose();
});

test("流式正文最终只完成一次，回执和引用目录分开", async () => {
  const store = await makeStore();
  assert.equal(await store.sendMessage("请描述窗外"), true);
  await waitFor(() => thread(store).activeRequest === null);
  const current = thread(store);
  const answers = current.messages.filter(
    (message) => message.role === "assistant" && message.state === "completed" && message.requestId !== null
  );
  assert.equal(answers.length, 1);
  assert.ok(answers[0]?.body.includes("窗外有竹林"));
  assert.deepEqual(answers[0]?.sourceIds, ["reference-request-1"]);
  const receipts = current.messages.filter((message) => message.role === "receipt");
  assert.equal(receipts.length, 1);
  assert.ok(receipts[0]?.body.includes("未派工"));
  assert.equal(current.sources["reference-request-1"]?.kind, "simulation");
  assert.equal(current.sources["receipt-request-1"]?.kind, "receipt");
  store.dispose();
});

test("重复 seq 与旧 epoch 不会重复正文或气泡", async () => {
  class DuplicatePort extends FakeChatPort {
    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      return super.subscribe(target, (event) => {
        onEvent(event);
        if (event.type === "text-delta" || event.type === "completed") onEvent(event);
      }, onDisconnect);
    }
  }
  const store = await makeStore(new DuplicatePort(1));
  await store.sendMessage("不要重复");
  await waitFor(() => thread(store).activeRequest === null);
  assert.equal(thread(store).messages.filter((message) => message.role === "receipt").length, 1);
  assert.equal(thread(store).messages.filter((message) => message.role === "assistant" && message.state === "completed" && message.requestId !== null).length, 1);
  store.dispose();

  class StalePort extends FakeChatPort {
    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      return super.subscribe(target, (event) => onEvent({ ...event, contextEpoch: event.contextEpoch - 1 }), onDisconnect);
    }
  }
  const stale = await makeStore(new StalePort(1));
  await stale.sendMessage("旧上下文不能进入");
  await delay(60);
  assert.equal(thread(stale).activeRequest, null);
  assert.equal(thread(stale).messages.some(
    (message) => message.role === "assistant" && message.requestId === "request-1"
  ), false);
  stale.dispose();
});

test("首片前后停止生成只取消助手气泡，院长原话和已发送状态不变", async () => {
  for (const afterFirstDelta of [false, true]) {
    const store = await makeStore(new FakeChatPort(10));
    const question = afterFirstDelta ? "首片后取消" : "首片前取消";
    await store.sendMessage(question);
    await waitFor(() => thread(store).activeRequest !== null);
    const directorBefore = thread(store).messages.find((message) => message.role === "director");
    assert.ok(directorBefore);
    let partial = "";
    if (afterFirstDelta) {
      await waitFor(() => (thread(store).activeRequest?.partialText.length ?? 0) > 0);
      partial = thread(store).activeRequest?.partialText ?? "";
    }
    await store.cancelGeneration();
    const director = thread(store).messages.find((message) => message.role === "director");
    assert.deepEqual(director, directorBefore);
    assert.equal(director?.body, question);
    assert.equal(director?.state, "completed");
    const assistant = thread(store).messages.find(
      (message) => message.role === "assistant" && message.requestId === "request-1"
    );
    assert.equal(assistant?.state, "cancelled");
    assert.equal(assistant?.body, partial);
    assert.equal(thread(store).activeRequest, null);
    await delay(30);
    assert.equal(thread(store).messages.some(
      (message) => message.role === "assistant" && message.state === "completed" && message.requestId === "request-1"
    ), false);
    assert.equal(thread(store).messages.find((message) => message.role === "director")?.body, question);
    store.dispose();
  }
});

test("断线重连按原序号重放，每个中间帧和最终正文都不重复", async () => {
  const events: ConversationEvent[] = [];
  class ReplayPort extends FakeChatPort {
    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      return super.subscribe(target, (event) => {
        if (target.conversationId === conversationIdOf("lab-a", "assistant")) events.push(event);
        onEvent(event);
      }, onDisconnect);
    }
  }
  const port = new ReplayPort(20);
  const store = await makeStore(port);
  await store.sendMessage("先流出窗外");
  await waitFor(() => thread(store).activeRequest?.partialText === "## 窗外有竹林");
  const partial = thread(store).activeRequest?.partialText ?? "";
  const firstDelta = events.find((event) => event.type === "text-delta");
  assert.ok(firstDelta && firstDelta.type === "text-delta");
  const directorBefore = thread(store).messages.find((message) => message.role === "director");
  assert.ok(directorBefore);
  store.simulateDisconnect();
  assert.equal(thread(store).connection, "offline");
  assert.equal(thread(store).activeRequest?.partialText, partial);
  assert.deepEqual(thread(store).messages.find((message) => message.role === "director"), directorBefore);
  assert.equal(thread(store).messages.find(
    (message) => message.role === "assistant" && message.requestId === firstDelta.requestId
  )?.state, "partial");
  assert.equal(events.some((event) => event.type === "error"), false);
  await store.reconnect();
  assert.equal(thread(store).activeRequest?.partialText, partial);
  await waitFor(() => events.filter(
    (event) => event.type === "text-delta" && event.seq === firstDelta.seq
  ).length === 2);
  assert.equal(thread(store).activeRequest?.partialText, partial);
  await waitFor(() => (thread(store).activeRequest?.partialText.length ?? 0) > partial.length);
  const received = thread(store).activeRequest?.partialText ?? "";
  assert.equal(received, LONG_MARKDOWN.slice(0, received.length));
  await waitFor(() => thread(store).activeRequest === null, 2_000);
  assert.equal(thread(store).messages.filter((message) => message.role === "director").length, 1);
  const recoveredDirector = thread(store).messages.find((message) => message.role === "director");
  assert.equal(recoveredDirector?.id, directorBefore.id);
  assert.equal(recoveredDirector?.body, directorBefore.body);
  assert.equal(recoveredDirector?.state, "completed");
  assert.equal(recoveredDirector?.requestId, directorBefore.requestId);
  assert.equal(thread(store).messages.filter((message) => message.role === "assistant" && message.state === "completed" && message.requestId !== null).length, 1);
  assert.equal(events.filter((event) => event.type === "completed").length, 1);
  assert.equal(events.some((event) => event.type === "error"), false);
  assert.ok(thread(store).messages.some((message) => message.body === LONG_MARKDOWN));
  store.dispose();
});


test("取消与重置后旧片段不复活，另一间实验室仍可完成", async () => {
  const store = await makeStore();
  await store.sendMessage("A 要重置");
  const previousEpoch = thread(store).contextEpoch;
  await store.resetConversation();
  assert.equal(thread(store).contextEpoch, previousEpoch + 1);
  assert.equal(thread(store).activeRequest, null);
  assert.equal(thread(store).messages.length, 1);
  store.selectWorkspace("lab-b");
  await store.sendMessage("B 继续");
  await waitFor(() => thread(store, "lab-b").activeRequest === null);
  assert.ok(thread(store, "lab-b").messages.some((message) => message.body === "在下雨"));
  await delay(50);
  assert.equal(thread(store).messages.length, 1);
  store.dispose();
});

test("快速切换保持独立正文与并发请求计数", async () => {
  const store = await makeStore();
  await store.sendMessage("A 流出");
  store.selectWorkspace("lab-b");
  await store.sendMessage("B 流出");
  await waitFor(() => thread(store).activeRequest === null && thread(store, "lab-b").activeRequest === null);
  assert.ok(thread(store).messages.some((message) => message.body.includes("窗外有竹林")));
  assert.ok(thread(store, "lab-b").messages.some((message) => message.body === "在下雨"));
  assert.equal(store.getSnapshot().activeRequestCount, 0);
  assert.equal(store.getSnapshot().activeConversationId, conversationIdOf("lab-b", "assistant"));
  store.dispose();
});


test("草稿、阅读位置、未读和回到最新均按会话保留", async () => {
  const store = await makeStore();
  store.setDraft("甲草稿");
  store.selectWorkspace("lab-b");
  store.setDraft("乙草稿");
  store.selectWorkspace("lab-a");
  assert.equal(thread(store).draft, "甲草稿");
  assert.equal(thread(store, "lab-b").draft, "乙草稿");
  store.onScroll(0, 1_000, 100);
  assert.equal(thread(store).readingHistory, true);
  await store.sendMessage("历史阅读中的新片段");
  await waitFor(() => thread(store).unreadCount > 0);
  store.scrollToLatest();
  assert.equal(thread(store).readingHistory, false);
  assert.equal(thread(store).unreadCount, 0);
  store.onScroll(900, 1_000, 100);
  assert.equal(thread(store).unreadCount, 0);
  store.dispose();
});

test("中文输入法组词期间不发送，结束后可正常发送", async () => {
  const store = await makeStore();
  store.setDraft("中文输入");
  store.setComposing(true);
  assert.equal(await store.sendMessage("中文输入"), false);
  store.setComposing(false);
  assert.equal(await store.sendMessage("中文输入"), true);
  store.dispose();
});


test("Markdown 支持表格、代码和技术文本，并禁止自动 HTML 与外部加载", () => {
  const blocks = parseMarkdown(LONG_MARKDOWN);
  assert.ok(blocks.some((block) => block.kind === "table"));
  assert.ok(blocks.some((block) => block.kind === "code"));
  const paragraph = blocks.find(
    (block) => block.kind === "paragraph" && block.inline.some((item) => item.kind === "link")
  );
  assert.ok(paragraph && paragraph.kind === "paragraph");
  const links = paragraph && paragraph.kind === "paragraph"
    ? paragraph.inline.filter((item) => item.kind === "link")
    : [];
  assert.equal(links[0]?.href, "https://example.com");
  const image = parseMarkdown("![敏感图片](javascript:alert(1))")[0];
  assert.ok(image && image.kind === "paragraph" && image.inline.some((item) => item.kind === "link" && item.href === null));
});

test("同一 clientMessageId 只消费一次，不同内容冲突被拒绝", async () => {
  const port = new FakeChatPort(1);
  const target: ConversationTarget = {
    scope: { kind: "workspace", workspaceId: "lab-a" },
    employeeId: "assistant",
    conversationId: "lab-a:assistant:main"
  };
  const input = { clientMessageId: "same-client", content: "同一条消息" };
  const first = await port.send(target, input);
  const second = await port.send(target, input);
  assert.equal(first.requestId, second.requestId);
  await assert.rejects(port.send(target, { ...input, content: "不同内容" }), /client-message-id-conflict/);
  port.dispose();
});






test("回执按目标、上下文代次和客户端编号隔离，服务端消息 ID 独立", async () => {
  const port = new FakeChatPort(1_000);
  const a = targetOf("lab-a", "assistant", conversationIdOf("lab-a", "assistant"));
  const b = targetOf("lab-b", "assistant", conversationIdOf("lab-b", "assistant"));
  const input = { clientMessageId: "same", content: "同文" };
  const firstA = await port.send(a, input);
  const firstB = await port.send(b, input);
  assert.equal(firstA.conversationId, a.conversationId);
  assert.equal(firstB.conversationId, b.conversationId);
  assert.notEqual(firstA.requestId, firstB.requestId);
  assert.notEqual(firstA.userMessageId, input.clientMessageId);
  assert.equal((await port.send(a, input)).requestId, firstA.requestId);
  await assert.rejects(port.send(a, { ...input, content: "异文" }), /client-message-id-conflict/);
  await port.reset(a);
  const resetA = await port.send(a, input);
  assert.equal(resetA.conversationId, a.conversationId);
  assert.equal(resetA.contextEpoch, firstA.contextEpoch + 1);
  assert.notEqual(resetA.requestId, firstA.requestId);
  assert.equal((await port.snapshot(a)).activeRequest?.requestId, resetA.requestId);
  assert.equal((await port.send(b, input)).requestId, firstB.requestId);
  port.dispose();
});

test("缺号会缓存并重同步，连续两条合法同文仍按序拼接", async () => {
  class GapPort extends FakeChatPort {
    listener: ((event: ConversationEvent) => void) | null = null;
    snapshotCount = 0;

    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      if (target.conversationId === conversationIdOf("lab-a", "assistant")) this.listener = onEvent;
      return super.subscribe(target, onEvent, onDisconnect);
    }

    override async snapshot(target: ConversationTarget) {
      if (target.conversationId === conversationIdOf("lab-a", "assistant")) this.snapshotCount += 1;
      return super.snapshot(target);
    }
  }
  const port = new GapPort(1_000);
  const store = await makeStore(port);
  await store.sendMessage("检查序号");
  const current = thread(store);
  const requestId = current.activeRequest?.requestId;
  assert.ok(requestId);
  const target = targetOf("lab-a", "assistant", current.conversationId);
  const delta = (seq: number, text: string): ConversationEvent => ({
    ...target,
    role: "assistant",
    type: "text-delta",
    requestId,
    seq,
    contextEpoch: current.contextEpoch,
    delta: text,
    at: seq
  });
  port.listener?.(delta(2, "同文"));
  port.listener?.(delta(3, "同文"));
  port.listener?.(delta(2, "同文"));
  assert.equal(thread(store).activeRequest?.partialText, "同文同文");
  assert.equal(thread(store).lastSeq, 3);
  port.listener?.(delta(5, "缺号不能拼接"));
  await waitFor(() => port.snapshotCount === 2);
  assert.equal(thread(store).lastSeq, 3);
  assert.equal(thread(store).activeRequest?.partialText, "同文同文");
  assert.equal(port.snapshotCount, 2);
  store.dispose();
});

test("外部重置清空旧引用和活动请求，迟到旧片段不影响另一实验室", async () => {
  class CapturePort extends FakeChatPort {
    listener: ((event: ConversationEvent) => void) | null = null;

    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      if (target.conversationId === conversationIdOf("lab-a", "assistant")) this.listener = onEvent;
      return super.subscribe(target, onEvent, onDisconnect);
    }
  }
  const port = new CapturePort(1);
  const store = await makeStore(port);
  await store.sendMessage("产生引用");
  await waitFor(() => thread(store).activeRequest === null);
  assert.ok(Object.keys(thread(store).sources).length > 0);
  const old = {
    epoch: thread(store).contextEpoch,
    lastSeq: thread(store).lastSeq,
    requestId: "request-1"
  };
  store.selectWorkspace("lab-b");
  await store.sendMessage("B 保持独立");
  await waitFor(() => thread(store, "lab-b").activeRequest === null);
  const target = targetOf("lab-a", "assistant", conversationIdOf("lab-a", "assistant"));
  await port.reset(target);
  await waitFor(() => thread(store).contextEpoch === old.epoch + 1);
  assert.equal(thread(store).activeRequest, null);
  assert.deepEqual(thread(store).sources, {});
  assert.equal(thread(store).messages.length, 1);
  port.listener?.({
    ...target,
    role: "assistant",
    type: "text-delta",
    requestId: old.requestId,
    seq: old.lastSeq + 1,
    contextEpoch: old.epoch,
    delta: "旧上下文不能复活",
    at: 1
  });
  await delay(20);
  assert.equal(thread(store).activeRequest, null);
  assert.equal(thread(store).messages.length, 1);
  assert.ok(thread(store, "lab-b").messages.some((message) => message.body === "在下雨"));
  store.dispose();
});

test("缺号读取中的旧快照晚到，不会覆盖已经重置的新上下文", async () => {
  class StaleSnapshotPort extends FakeChatPort {
    listener: ((event: ConversationEvent) => void) | null = null;
    holdNext = false;
    private release: (() => void) | null = null;

    get holding(): boolean {
      return this.release !== null;
    }

    releaseSnapshot(): void {
      this.release?.();
      this.release = null;
    }

    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      if (target.conversationId === conversationIdOf("lab-a", "assistant")) this.listener = onEvent;
      return super.subscribe(target, onEvent, onDisconnect);
    }

    override async snapshot(target: ConversationTarget) {
      const snapshot = await super.snapshot(target);
      if (target.conversationId === conversationIdOf("lab-a", "assistant") && this.holdNext) {
        this.holdNext = false;
        await new Promise<void>((resolve) => {
          this.release = resolve;
        });
      }
      return snapshot;
    }
  }
  const port = new StaleSnapshotPort(1_000);
  const store = await makeStore(port);
  await store.sendMessage("等待旧快照");
  const current = thread(store);
  const requestId = current.activeRequest?.requestId;
  assert.ok(requestId);
  const target = targetOf("lab-a", "assistant", current.conversationId);
  port.holdNext = true;
  port.listener?.({
    ...target,
    role: "assistant",
    type: "text-delta",
    requestId,
    seq: current.lastSeq + 2,
    contextEpoch: current.contextEpoch,
    delta: "缺号",
    at: 1
  });
  await waitFor(() => port.holding);
  await store.resetConversation();
  assert.equal(thread(store).contextEpoch, current.contextEpoch + 1);
  assert.equal(thread(store).activeRequest, null);
  port.releaseSnapshot();
  await delay(20);
  assert.equal(thread(store).contextEpoch, current.contextEpoch + 1);
  assert.equal(thread(store).activeRequest, null);
  assert.deepEqual(thread(store).sources, {});
  store.dispose();
});

test("重置前发送的迟到失败不会把新会话改为离线", async () => {
  class LateFailurePort extends FakeChatPort {
    private rejectReceipt: ((error: Error) => void) | null = null;

    get waiting(): boolean {
      return this.rejectReceipt !== null;
    }

    reject(): void {
      this.rejectReceipt?.(new Error("old-receipt-lost"));
      this.rejectReceipt = null;
    }

    override async send(target: ConversationTarget, input: { readonly clientMessageId: string; readonly content: string }) {
      await super.send(target, input);
      return new Promise<ConversationSendReceipt>((_, reject) => {
        this.rejectReceipt = reject;
      });
    }
  }
  const port = new LateFailurePort(1_000);
  const store = await makeStore(port);
  const pending = store.sendMessage("新一轮前发出");
  await waitFor(() => port.waiting && thread(store).activeRequest !== null);
  const previousEpoch = thread(store).contextEpoch;
  await store.resetConversation();
  port.reject();
  assert.equal(await pending, false);
  assert.equal(thread(store).contextEpoch, previousEpoch + 1);
  assert.equal(thread(store).connection, "online");
  assert.equal(thread(store).failure, null);
  assert.equal(thread(store).activeRequest, null);
  store.dispose();
});

test("发送回执晚到和跨实验室切换时，用户消息 ID 与正文归属保持稳定", async () => {
  class DelayedReceiptPort extends FakeChatPort {
    private releaseReceipt: (() => void) | null = null;

    get waiting(): boolean {
      return this.releaseReceipt !== null;
    }

    release(): void {
      this.releaseReceipt?.();
      this.releaseReceipt = null;
    }

    override async send(target: ConversationTarget, input: { readonly clientMessageId: string; readonly content: string }) {
      const receipt = await super.send(target, input);
      if (target.conversationId === conversationIdOf("lab-a", "assistant")) {
        await new Promise<void>((resolve) => {
          this.releaseReceipt = resolve;
        });
      }
      return receipt;
    }
  }
  const port = new DelayedReceiptPort(1);
  const store = await makeStore(port);
  const pendingA = store.sendMessage("A 的消息");
  await waitFor(() => port.waiting && thread(store).activeRequest !== null);
  assert.equal(thread(store).messages.filter((message) => message.role === "director").length, 1);
  assert.equal(thread(store).messages.find((message) => message.role === "director")?.id, "user-request-1");
  assert.equal(thread(store).messages.some((message) => message.id.startsWith("client-")), false);
  store.selectWorkspace("lab-b");
  assert.equal(await store.sendMessage("B 的消息"), true);
  await waitFor(() => thread(store, "lab-b").activeRequest === null);
  port.release();
  assert.equal(await pendingA, true);
  await waitFor(() => thread(store).activeRequest === null);
  assert.equal(thread(store).messages.filter((message) => message.role === "director").length, 1);
  assert.equal(thread(store).messages.find((message) => message.role === "director")?.id, "user-request-1");
  assert.equal(thread(store, "lab-b").messages.filter((message) => message.role === "director").length, 1);
  assert.equal(thread(store, "lab-b").messages.find((message) => message.role === "director")?.body, "B 的消息");
  store.dispose();
});

test("缺失事件补到后立即接续缓存，重复和跨代次片段不进入正文", async () => {
  class OrderedPort extends FakeChatPort {
    listener: ((event: ConversationEvent) => void) | null = null;
    snapshotCount = 0;

    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      if (target.conversationId === conversationIdOf("lab-a", "assistant")) this.listener = onEvent;
      return super.subscribe(target, onEvent, onDisconnect);
    }

    override async snapshot(target: ConversationTarget) {
      if (target.conversationId === conversationIdOf("lab-a", "assistant")) this.snapshotCount += 1;
      return super.snapshot(target);
    }
  }
  const port = new OrderedPort(60_000);
  const store = await makeStore(port);
  await store.sendMessage("按原序号补齐");
  const current = thread(store);
  const requestId = current.activeRequest?.requestId;
  assert.ok(requestId);
  const target = targetOf("lab-a", "assistant", current.conversationId);
  const delta = (seq: number, text: string, contextEpoch = current.contextEpoch): ConversationEvent => ({
    ...target,
    role: "assistant",
    type: "text-delta",
    requestId,
    seq,
    contextEpoch,
    delta: text,
    at: seq
  });
  port.listener?.(delta(3, "林"));
  await waitFor(() => port.snapshotCount === 2);
  assert.equal(thread(store).lastSeq, 1);
  assert.equal(thread(store).activeRequest?.partialText, "");
  port.listener?.(delta(2, "竹"));
  assert.equal(thread(store).lastSeq, 3);
  assert.equal(thread(store).activeRequest?.partialText, "竹林");
  port.listener?.(delta(2, "竹"));
  port.listener?.(delta(3, "林"));
  assert.equal(thread(store).lastSeq, 3);
  assert.equal(thread(store).activeRequest?.partialText, "竹林");
  assert.equal(port.snapshotCount, 2);
  port.listener?.(delta(4, "旧代次", current.contextEpoch - 1));
  port.listener?.(delta(4, "未来代次", current.contextEpoch + 1));
  await delay(10);
  assert.equal(thread(store).lastSeq, 3);
  assert.equal(thread(store).activeRequest?.partialText, "竹林");
  store.dispose();
});

test("真正的请求错误只结束助手请求，保留失败摘要和院长原话并允许再次发送", async () => {
  class TerminalPort extends FakeChatPort {
    listener: ((event: ConversationEvent) => void) | null = null;

    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      if (target.conversationId === conversationIdOf("lab-a", "assistant")) this.listener = onEvent;
      return super.subscribe(target, onEvent, onDisconnect);
    }
  }
  const port = new TerminalPort(60_000);
  const store = await makeStore(port);
  const question = "保留请求失败前的原话";
  await store.sendMessage(question);
  const current = thread(store);
  const requestId = current.activeRequest?.requestId;
  assert.ok(requestId);
  const target = targetOf("lab-a", "assistant", current.conversationId);
  const base = {
    ...target,
    role: "assistant" as const,
    requestId,
    contextEpoch: current.contextEpoch,
    at: 1
  };
  port.listener?.({ ...base, type: "text-delta", seq: 2, delta: "半句" });
  const terminalError: ConversationEvent = {
    ...base,
    type: "error",
    seq: 3,
    partialText: "半句",
    error: { code: "rate-limited", message: "请稍后重试", retryable: true }
  };
  port.listener?.(terminalError);
  assert.equal(thread(store).activeRequest, null);
  assert.equal(thread(store).connection, "online");
  assert.equal(thread(store).failure, "请稍后重试");
  assert.equal(thread(store).lastSeq, 3);
  const director = thread(store).messages.find((message) => message.role === "director");
  assert.equal(director?.body, question);
  assert.equal(director?.state, "completed");
  assert.equal(director?.id, "user-request-1");
  assert.equal(thread(store).messages.find(
    (message) => message.role === "assistant" && message.requestId === requestId
  )?.state, "failed");
  assert.equal(thread(store).messages.find(
    (message) => message.role === "assistant" && message.requestId === requestId
  )?.body, "半句");
  port.listener?.(terminalError);
  assert.equal(thread(store).lastSeq, 3);
  assert.equal(thread(store).messages.filter(
    (message) => message.role === "assistant" && message.requestId === requestId && message.state === "failed"
  ).length, 1);
  assert.equal(thread(store).messages.some(
    (message) => message.role === "assistant" && message.requestId === requestId && message.state === "completed"
  ), false);
  let reached = false;
  port.send = async (nextTarget, input) => {
    reached = true;
    return {
      ...nextTarget,
      role: "assistant",
      requestId: "next-request",
      contextEpoch: current.contextEpoch,
      startedSeq: 4,
      userMessageId: `new-user-${input.clientMessageId}`,
      assistantMessageId: "new-assistant"
    };
  };
  assert.equal(await store.sendMessage("失败后主动再问"), true);
  assert.equal(reached, true);
  assert.equal(thread(store).messages.find((message) => message.role === "director")?.body, question);
  store.dispose();
});

test("离线替身对读写、订阅、取消和重置校验完整目标绑定", async () => {
  const port = new FakeChatPort(60_000);
  const a = targetOf("lab-a", "assistant", conversationIdOf("lab-a", "assistant"));
  const question = "只能由 A 读取";
  const receipt = await port.send(a, { clientMessageId: "a-only", content: question });
  const mismatches = [
    targetOf("lab-b", "assistant", a.conversationId),
    targetOf("lab-a", "reviewer", a.conversationId)
  ];
  for (const wrong of mismatches) {
    await assert.rejects(port.snapshot(wrong), /conversation-target-mismatch/);
    await assert.rejects(port.subscribe(wrong, () => {}, () => {}), /conversation-target-mismatch/);
    await assert.rejects(
      port.send(wrong, { clientMessageId: "wrong-target", content: "不得写入" }),
      /conversation-target-mismatch/
    );
    await assert.rejects(port.cancel(wrong, receipt.requestId), /conversation-target-mismatch/);
    await assert.rejects(port.reset(wrong), /conversation-target-mismatch/);
    assert.throws(() => port.simulateDisconnect(wrong), /conversation-target-mismatch/);
    const original = await port.snapshot(a);
    assert.equal(original.activeRequest?.requestId, receipt.requestId);
    assert.equal(original.contextEpoch, receipt.contextEpoch);
    assert.ok(original.messages.some((message) => message.role === "user" && message.content === question));
    assert.equal(original.messages.some((message) => message.content === "不得写入"), false);
  }
  port.dispose();
});

test("首份快照建立零代次，订阅期间的事件缓存后接续首答", async () => {
  class ColdStartPort extends FakeChatPort {
    listener: ((event: ConversationEvent) => void) | null = null;
    private injected = false;

    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      const unsubscribe = await super.subscribe(target, onEvent, onDisconnect);
      if (target.conversationId === conversationIdOf("lab-a", "assistant") && !this.injected) {
        this.injected = true;
        this.listener = onEvent;
        const base = { ...target, role: "assistant" as const, contextEpoch: 0, requestId: "request-1", at: 1 };
        onEvent({
          ...base,
          type: "started",
          seq: 1,
          userMessageId: "user-request-1",
          assistantMessageId: "assistant-request-1",
          model: "offline-demo"
        });
        onEvent({ ...base, type: "text-delta", seq: 2, delta: "新会话首答" });
      }
      return unsubscribe;
    }
  }
  const port = new ColdStartPort(60_000);
  const target = targetOf("lab-a", "assistant", conversationIdOf("lab-a", "assistant"));
  await port.send(target, { clientMessageId: "cold-start", content: "第一问" });
  const store = await makeStore(port);
  assert.equal(thread(store).contextEpoch, 0);
  assert.equal(thread(store).lastSeq, 2);
  assert.equal(thread(store).activeRequest?.partialText, "新会话首答");
  port.listener?.({
    ...target,
    role: "assistant",
    type: "completed",
    seq: 3,
    contextEpoch: 0,
    requestId: "request-1",
    messageId: "assistant-request-1",
    text: "新会话首答",
    finishReason: "stop",
    usage: null,
    model: "offline-demo",
    at: 3
  });
  assert.equal(thread(store).activeRequest, null);
  assert.ok(thread(store).messages.some((message) => message.role === "director" && message.body === "第一问"));
  assert.ok(thread(store).messages.some(
    (message) => message.role === "assistant" && message.state === "completed" && message.body === "新会话首答"
  ));
  store.dispose();
});

test("已有非零代次由首份快照建立，旧代次事件仍被拒绝", async () => {
  class ExistingPort extends FakeChatPort {
    listener: ((event: ConversationEvent) => void) | null = null;

    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      if (target.conversationId === conversationIdOf("lab-a", "assistant")) this.listener = onEvent;
      return super.subscribe(target, onEvent, onDisconnect);
    }
  }
  const port = new ExistingPort(1);
  const target = targetOf("lab-a", "assistant", conversationIdOf("lab-a", "assistant"));
  await port.snapshot(target);
  await port.reset(target);
  await port.reset(target);
  const store = await makeStore(port);
  assert.equal(thread(store).contextEpoch, 2);
  await store.sendMessage("已有会话的新问题");
  await waitFor(() => thread(store).activeRequest === null);
  assert.ok(thread(store).messages.some((message) => message.body === LONG_MARKDOWN));
  port.listener?.({
    ...target,
    role: "assistant",
    type: "text-delta",
    seq: thread(store).lastSeq + 1,
    contextEpoch: 1,
    requestId: "old-request",
    delta: "旧代次正文",
    at: 1
  });
  await delay(20);
  assert.equal(thread(store).contextEpoch, 2);
  assert.equal(thread(store).messages.some((message) => message.body.includes("旧代次正文")), false);
  store.dispose();
});

test("保留端口重建多个 Store 后，同文与异文主动发送均使用唯一编号", async () => {
  const service = new FakeChatPort(1);
  const clientIds: string[] = [];
  const port: ResettableChatPort = {
    snapshot: (target) => service.snapshot(target),
    subscribe: (target, onEvent, onDisconnect) => service.subscribe(target, onEvent, onDisconnect),
    send: async (target, input) => {
      clientIds.push(input.clientMessageId);
      return service.send(target, input);
    },
    cancel: (target, requestId) => service.cancel(target, requestId),
    reset: (target) => service.reset(target),
    dispose: () => {}
  };
  for (const question of ["原提问", "原提问", "新提问"]) {
    const store = await makeStore(port);
    assert.equal(await store.sendMessage(question), true);
    await waitFor(() => thread(store).activeRequest === null);
    store.dispose();
  }
  assert.equal(clientIds.length, 3);
  assert.equal(new Set(clientIds).size, 3);
  const target = targetOf("lab-a", "assistant", conversationIdOf("lab-a", "assistant"));
  const snapshot = await service.snapshot(target);
  assert.deepEqual(snapshot.messages.filter((message) => message.role === "user").map((message) => message.content), [
    "原提问", "原提问", "新提问"
  ]);
  assert.equal(snapshot.messages.filter(
    (message) => message.role === "assistant" && message.id.startsWith("assistant-request-")
  ).length, 3);
  service.dispose();
});

test("业务拒绝保持在线并展示原因，后续主动发送仍可完成", async () => {
  class BusinessPort extends FakeChatPort {
    private rejectNext = true;

    override async send(target: ConversationTarget, input: { readonly clientMessageId: string; readonly content: string }) {
      if (this.rejectNext) {
        this.rejectNext = false;
        const error = new Error("这条消息未通过业务校验") as Error & { code: "client-message-conflict" };
        error.code = "client-message-conflict";
        throw error;
      }
      return super.send(target, input);
    }
  }
  const store = await makeStore(new BusinessPort(1));
  assert.equal(await store.sendMessage("业务拒绝"), false);
  assert.equal(thread(store).connection, "online");
  assert.equal(thread(store).failure, "这条消息未通过业务校验");
  assert.equal(thread(store).activeRequest, null);
  assert.equal(await store.sendMessage("重新提问"), true);
  await waitFor(() => thread(store).activeRequest === null);
  assert.equal(thread(store).connection, "online");
  assert.equal(thread(store).failure, null);
  store.dispose();
});

test("首次重连订阅失败保持 offline，网络恢复后可重试且不重复发送", async () => {
  class RetryPort extends FakeChatPort {
    blocked = false;
    sendCount = 0;

    override async subscribe(target: ConversationTarget, onEvent: (event: ConversationEvent) => void, onDisconnect: () => void) {
      if (this.blocked && target.conversationId === conversationIdOf("lab-a", "assistant")) {
        const error = new Error("connection-lost") as Error & { code: "connection-lost" };
        error.code = "connection-lost";
        throw error;
      }
      return super.subscribe(target, onEvent, onDisconnect);
    }

    override async send(target: ConversationTarget, input: { readonly clientMessageId: string; readonly content: string }) {
      this.sendCount += 1;
      return super.send(target, input);
    }
  }
  const port = new RetryPort(5);
  const store = await makeStore(port);
  await store.sendMessage("重连不能重发");
  await waitFor(() => (thread(store).activeRequest?.partialText.length ?? 0) > 0);
  store.simulateDisconnect();
  const partial = thread(store).activeRequest?.partialText;
  assert.ok(partial);
  port.blocked = true;
  await store.reconnect();
  assert.equal(thread(store).connection, "offline");
  assert.equal(thread(store).failure, "连接尚未恢复，请稍后重试。");
  assert.equal(thread(store).activeRequest?.partialText, partial);
  port.blocked = false;
  await store.reconnect();
  await waitFor(() => thread(store).activeRequest === null, 2_000);
  assert.equal(thread(store).connection, "online");
  assert.equal(thread(store).failure, null);
  assert.equal(port.sendCount, 1);
  assert.equal(thread(store).messages.filter((message) => message.role === "director").length, 1);
  assert.equal(thread(store).messages.filter(
    (message) => message.role === "assistant" && message.state === "completed" && message.body === LONG_MARKDOWN
  ).length, 1);
  store.dispose();
});

test("发送回执丢失后由快照恢复原请求，不重新发送", async () => {
  class LostReceiptPort extends FakeChatPort {
    sendCount = 0;

    override async send(
      target: ConversationTarget,
      input: { readonly clientMessageId: string; readonly content: string }
    ): Promise<ConversationSendReceipt> {
      this.sendCount += 1;
      await super.send(target, input);
      const error = new Error("发送结果暂时未知") as Error & { code: "outcome-unknown" };
      error.code = "outcome-unknown";
      throw error;
    }
  }
  const port = new LostReceiptPort(5);
  const store = await makeStore(port);
  assert.equal(await store.sendMessage("回执丢失"), false);
  assert.equal(thread(store).connection, "offline");
  await waitFor(() => (thread(store).activeRequest?.partialText.length ?? 0) > 0);
  store.simulateDisconnect();
  const partial = thread(store).activeRequest?.partialText;
  await store.reconnect();
  assert.equal(thread(store).activeRequest?.partialText, partial);
  await waitFor(() => thread(store).activeRequest === null, 2_000);
  assert.equal(port.sendCount, 1);
  assert.equal(thread(store).messages.filter((message) => message.role === "director").length, 1);
  assert.equal(thread(store).messages.filter(
    (message) => message.role === "assistant" && message.state === "completed" && message.body === LONG_MARKDOWN
  ).length, 1);
  store.dispose();
});
