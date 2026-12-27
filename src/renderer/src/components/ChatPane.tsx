import { useEffectEvent, useLayoutEffect, useRef } from "react";
import type { EmployeeSnapshot } from "../../../shared/world";
import type { ConversationMessage } from "../../../shared/conversation";
import { portraitUrl } from "../scene/portraits";
import { Ink } from "./Ink";
import { formatTime, metaOf } from "./conversationText";
import { MessageText } from "./MessageText";
import type { DeskThread } from "./useOfficeThreads";

type Props = {
  thread: DeskThread;
  person: EmployeeSnapshot;
  status: string;
  workspace: boolean;
  busy: boolean;
  failed: boolean;
  visible: boolean;
  covered: boolean;
  fold: () => void;
  report: (receipt: ConversationMessage) => void;
};

export function ChatPane({ thread, person, status, workspace, busy, failed, visible, covered, fold, report }: Props) {
  const { key, draft, messages, positions, unread, markRead } = thread;
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const committed = useRef(-Infinity);
  const follows = useRef(true);
  const last = messages.at(-1);
  const acknowledge = useEffectEvent(markRead);
  const portrait = portraitUrl(person.id);
  useLayoutEffect(() => {
    const box = input.current!;
    box.style.height = "auto";
    box.style.height = Math.min(125, Math.max(48, box.scrollHeight)) + "px";
  }, [draft, visible]);

  useLayoutEffect(() => {
    if (!visible) return;
    const log = list.current!, box = input.current!;
    const saved = positions.get(key);
    const blocks = () => Array.from(log.querySelectorAll<HTMLElement>("pre, .scroll"));
    log.scrollTop = saved?.top ?? log.scrollHeight;
    if (saved) {
      blocks().forEach((el,i) => { el.scrollLeft = saved.left[i] ?? 0; });
      box.setSelectionRange(saved.start, saved.end);
    }
    follows.current = saved?.atBottom ?? true;
    return () => {
      positions.set(key, { top: log.scrollTop, atBottom: follows.current, left: blocks().map(el => el.scrollLeft),
        start: box.selectionStart, end: box.selectionEnd });
    };
  }, [key, positions, visible]);

  useLayoutEffect(() => {
    if (!visible || covered) return;
    const log = list.current!;
    if (follows.current) {
      log.scrollTop = log.scrollHeight;
      if (unread) acknowledge();
    }
  }, [visible, covered, last, unread, busy, thread.error]);

  function submit() {
    if (composing.current || busy || failed || !draft.trim()) return;
    follows.current = true;
    void thread.submit();
  }
  const name = person.displayName;
  return <aside id="chat" className="conversation-panel" aria-label="对话">
    <header id="identity">
      <div id="who"><h2 className="conversation-panel__context">{name}</h2>
        <small>{person.title}</small><span className={"status" + (status.includes("确认") ? " pending" : "")}>
          <Ink name={busy || status.includes("确认") ? "clock" : "leaf"} size={15} />{status}
        </span></div>
      <button id="fold" className="square" aria-label="收起对话" title="收起对话" onClick={fold}><Ink name="fold" /></button>
    </header>
    <div id="threads">
      <div className="thread conversation-panel__messages" ref={list} tabIndex={0} role="log"
        aria-live="polite" aria-label={"与" + name + "的对话"} onScroll={e => {
          if (!visible || covered) return;
          const log = e.currentTarget;
          follows.current = log.scrollHeight - log.clientHeight - log.scrollTop < 16;
          if (unread && follows.current) markRead();
        }}>
        <div className="line">{workspace ? "工作区对话" : "本地演示"}</div>
        {!messages.length && <p className="empty">还没有消息。{name}只在这里回答你的提问。</p>}
        {messages.map(m => m.sender === "director" ?
          <div key={m.id} className="mine"><MessageText body={m.body} /><small>院长　{formatTime(m.sentAt)}</small></div> :
          <section key={m.id} className="reply">
            <div className="by">{portrait && <img src={portrait} alt="" />}{name}
              <small>{workspace && !m.origin ? formatTime(m.sentAt) + " · 工作区" : metaOf(m)}</small></div>
            <MessageText body={m.body} />
            {m.origin === "workspace-receipt" && <button className="reportlink" onClick={() => report(m)}>
              <span className="papericon"><Ink name="report" /></span>
              <span><strong>查看工作区回执</strong><small>原始消息与来源　·　只读</small></span><Ink name="right" />
            </button>}
          </section>)}
        {busy && <p className="typing" role="status">正在等待工作区响应…</p>}
        {failed && <p role="alert">工作区恢复失败，请重新打开窗口。当前无法发送。</p>}
        {thread.error && <p role="alert">{thread.error}</p>}
      </div>
      {unread && <button className="jump" onClick={() => {
        const log = list.current!;
        log.scrollTop = log.scrollHeight;
        follows.current = true;
        markRead();
      }}>查看新消息 <Ink name="down" size={15} /></button>}
    </div>
    <div id="composer"><div className="entry">
      <textarea aria-label="消息输入" className="conversation-panel__input" rows={2} ref={input}
        placeholder={"与" + name + "聊聊…"} value={draft}
        onChange={e => thread.edit(e.target.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; committed.current = performance.now(); }}
        onKeyUp={() => { committed.current = -Infinity; }}
        onBlur={() => { composing.current = false; committed.current = -Infinity; }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return;
          const selecting = performance.now() - committed.current < 100;
          committed.current = -Infinity;
          if (e.key !== "Enter" || e.shiftKey) return;
          e.preventDefault();
          // WebKit may deliver the candidate's Enter just after compositionend.
          // Guard that key only. Button clicks and the next key cycle remain available.
          if (!selecting && !e.repeat) submit();
        }} />
      <div className="sendline">
        <small>{workspace ? "以工作区回执为准" : "模拟对话"}　Shift + Enter 换行</small>
        <button id="send" className="conversation-panel__send" disabled={busy || failed || !draft.trim()}
          onClick={submit} aria-label="发送" title="Enter 发送"><Ink name="send" /></button>
      </div>
    </div></div>
  </aside>;
}
