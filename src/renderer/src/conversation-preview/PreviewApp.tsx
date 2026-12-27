import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { PREVIEW_EMPLOYEES, PREVIEW_WORKSPACES, conversationIdOf } from "./chatPort";
import type { PreviewMessage } from "./store";
import { ConversationStore } from "./store";
import { MarkdownContent } from "./MarkdownContent";

function MessageView({ message, employeeName, onSource }: { readonly message: PreviewMessage; readonly employeeName: string; readonly onSource: (id: string) => void }) {
  const roleLabel = message.role === "director" ? "院长" : message.role === "receipt" ? "模拟回执" : employeeName;
  return (
    <article className={`preview-message preview-message--${message.role}`}>
      <div className="preview-message__meta">
        <strong>{roleLabel}</strong>
        {message.state === "partial" ? <span>正在生成</span> : null}
        {message.state === "cancelled" ? <span>已取消</span> : null}
        {message.state === "failed" ? <span>失败</span> : null}
      </div>
      <div className="preview-message__body"><MarkdownContent source={message.body} /></div>
      {message.sourceIds.length > 0 ? (
        <div className="preview-message__links">
          {message.sourceIds.map((id) => (
            <button key={id} type="button" onClick={() => onSource(id)}>引用与来源</button>
          ))}
        </div>
      ) : null}
    </article>
  );
}

export function PreviewApp() {
  const [store] = useState(() => new ConversationStore());
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const thread = snapshot.activeThread;

  useEffect(() => {
    void store.initialize();
    return () => store.dispose();
  }, [store]);

  useEffect(() => {
    setSourceId(null);
  }, [snapshot.activeConversationId]);

  useLayoutEffect(() => {
    if (viewportRef.current) {
      viewportRef.current.scrollTop = thread.scrollTop;
    }
  }, [thread.conversationId, thread.scrollTop]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport && !thread.readingHistory) {
      viewport.scrollTop = viewport.scrollHeight;
    }
  }, [thread.activeRequest?.partialText, thread.messages, thread.conversationId]);

  const source = sourceId ? thread.sources[sourceId] : undefined;
  const activeWorkspace = PREVIEW_WORKSPACES.find((workspace) => workspace.id === snapshot.activeWorkspaceId);
  const activeEmployee = PREVIEW_EMPLOYEES.find((employee) => employee.id === snapshot.activeEmployeeId);

  return (
    <main className="conversation-preview">
      <header className="preview-header">
        <div>
          <p className="preview-eyebrow">知墨 · 独立对话预览</p>
          <h1>{activeWorkspace?.name} · {activeEmployee?.name}</h1>
        </div>
        <div className="preview-header__facts">
          <span className="preview-badge">离线替身</span>
          <span>{snapshot.activeRequestCount} 条生成中</span>
        </div>
      </header>

      <div className="preview-layout">
        <aside className="preview-sidebar" aria-label="实验室和员工">
          <section>
            <h2>实验室</h2>
            <div className="preview-workspaces">
              {PREVIEW_WORKSPACES.map((workspace) => {
                const unread = snapshot.threads[conversationIdOf(workspace.id, snapshot.activeEmployeeId)]?.unreadCount ?? 0;
                return (
                  <button
                    key={workspace.id}
                    type="button"
                    className={workspace.id === snapshot.activeWorkspaceId ? "is-active" : ""}
                    onClick={() => store.selectWorkspace(workspace.id)}
                  >
                    <span>{workspace.name}</span>
                    {unread > 0 ? <span className="preview-unread">{unread}</span> : null}
                  </button>
                );
              })}
            </div>
          </section>
          <section>
            <h2>员工</h2>
            <div className="preview-workspaces">
              {PREVIEW_EMPLOYEES.map((employee) => {
                const unread = snapshot.threads[conversationIdOf(snapshot.activeWorkspaceId, employee.id)]?.unreadCount ?? 0;
                return (
                  <button
                    key={employee.id}
                    type="button"
                    className={employee.id === snapshot.activeEmployeeId ? "is-active" : ""}
                    onClick={() => store.selectEmployee(employee.id)}
                  >
                    <span>{employee.name}</span>
                    {unread > 0 ? <span className="preview-unread">{unread}</span> : null}
                  </button>
                );
              })}
            </div>
          </section>
        </aside>

        <section className="preview-conversation" aria-label="当前对话">
          <div className="preview-toolbar">
            <span className={`preview-connection preview-connection--${thread.connection}`}>
              {thread.connection === "online" ? "连接正常" : thread.connection === "reconnecting" ? "正在恢复" : "连接中断"}
            </span>
            <div className="preview-toolbar__actions">
              {thread.connection === "offline" ? <button type="button" onClick={() => void store.reconnect()}>恢复连接</button> : null}
              <button type="button" onClick={() => store.simulateDisconnect()}>模拟断线</button>
              <button type="button" disabled={!thread.activeRequest} onClick={() => void store.cancelGeneration()}>停止生成</button>
              <button type="button" onClick={() => void store.resetConversation()}>重置对话</button>
            </div>
          </div>

          <div
            ref={viewportRef}
            className="preview-messages"
            role="log"
            aria-live="polite"
            onScroll={(event) => {
              const element = event.currentTarget;
              store.onScroll(element.scrollTop, element.scrollHeight, element.clientHeight);
            }}
          >
            {thread.messages.map((message) => (
              <MessageView key={message.id} message={message} employeeName={activeEmployee?.name ?? "知墨"} onSource={setSourceId} />
            ))}
          </div>

          {thread.failure ? <p className="preview-failure" role="alert">{thread.failure}</p> : null}
          {thread.unreadCount > 0 || thread.readingHistory ? (
            <button type="button" className="preview-latest" onClick={() => store.scrollToLatest()}>
              {thread.unreadCount > 0 ? `${thread.unreadCount} 条新片段，回到最新` : "回到最新"}
            </button>
          ) : null}

          <div className="preview-composer">
            <textarea
              aria-label="消息输入"
              value={thread.draft}
              placeholder={`对${activeEmployee?.name ?? "知墨"}说点什么…`}
              rows={3}
              onChange={(event) => store.setDraft(event.target.value)}
              onCompositionStart={() => store.setComposing(true)}
              onCompositionEnd={() => store.setComposing(false)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey) return;
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                void store.sendMessage(thread.draft);
              }}
            />
            <div className="preview-composer__footer">
              <span>中文输入法和纯文本安全 Markdown。不会产生真实任务。</span>
              <button
                type="button"
                disabled={!thread.draft.trim() || thread.composing || Boolean(thread.activeRequest)}
                onClick={() => void store.sendMessage(thread.draft)}
              >
                发送
              </button>
            </div>
          </div>
        </section>

        {source ? (
          <aside className="preview-source" aria-label="引用来源">
            <button type="button" className="preview-source__close" onClick={() => setSourceId(null)} aria-label="关闭来源">关闭</button>
            <p className="preview-eyebrow">{source.kind === "receipt" ? "模拟任务回执" : "模拟资料"}</p>
            <h2>{source.title}</h2>
            <p>{source.body}</p>
            <small>只读展示，不具备任何授权效力。</small>
          </aside>
        ) : null}
      </div>
    </main>
  );
}
