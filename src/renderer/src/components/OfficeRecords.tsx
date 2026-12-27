import { useLayoutEffect, useRef, useState } from "react";
import type { ConversationMessage } from "../../../shared/conversation";
import type { WorkspaceConversationSnapshot } from "../workspaces/conversationController";
import { Ink } from "./Ink";
import { MessageText } from "./MessageText";

const titles = {
  board: "院内黑板", letter: "院内信笺", report: "交付报告",
  receipt: "工作区回执", evidence: "原始证据", info: "关于当前对话", stop: "安全中断"
};
export type RecordPage = { page: keyof typeof titles; receipt?: ConversationMessage };
type Level = RecordPage & { top?: number; focus?: HTMLElement | null };

export function OfficeRecords({ first, snapshot, close }: {
  first: RecordPage; snapshot?: WorkspaceConversationSnapshot; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [stack, setStack] = useState<Level[]>([first]);
  const current = stack.at(-1)!;
  const { page, receipt } = current;
  const pending = snapshot?.pending;
  const records = snapshot?.messages.filter(m => m.origin === "workspace-receipt") ?? [];
  const inventory = pending?.inventory;
  const expired = pending && pending.expiresAt <= Date.now();

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const el = dialog.current!;
    const target = current.focus?.isConnected ? current.focus : el.querySelector("button");
    target?.focus({ preventScroll: true });
    el.scrollTop = current.top ?? 0;
  }, [current]);

  function open(next: RecordPage) {
    const previous = { ...current, top: dialog.current!.scrollTop,
      focus: document.activeElement instanceof HTMLElement ? document.activeElement : null };
    setStack([...stack.slice(0,-1), previous, next]);
  }
  function back() {
    if (stack.length === 1) close();
    else setStack(stack.slice(0,-1));
  }
  const date = (m: ConversationMessage) => new Date(m.sentAt).toLocaleString("zh-CN", {hour12:false});
  return <dialog ref={dialog} aria-labelledby="docTitle"
    onKeyDown={e => {
      // Consecutive native dialog cancels need not be cancelable in Chromium.
      if (e.key === "Escape" && !e.nativeEvent.isComposing) {
        e.preventDefault();
        if (!e.repeat) back();
      }
    }}
    onCancel={e => { e.preventDefault(); back(); }}>
    <div className="docbar">
      {stack.length > 1 && <button onClick={back}><Ink name="back" />返回</button>}
      <h2 id="docTitle">{titles[page]}</h2>
      <small>{page === "stop" || page === "info" ? "听雨轩" : "只读"}</small>
      <button aria-label="关闭当前层" onClick={back}><Ink name="cross" /></button>
    </div>
    <div className="content">
      {page === "board" && <div className="blackboard"><small>听雨轩　/　院内记录</small>
        <h3>黑板暂未接入</h3><p>这里还没有可查看的院内记录。</p></div>}
      {page === "letter" && <div className="stationery"><small>听雨轩　/　来信</small>
        <h3>信笺暂未接入</h3><p>这里还没有可阅读的来信。</p></div>}
      {page === "report" && <>
        <div className="meta"><Ink name="report" />{snapshot?.activeWorkspace?.displayName ?? "乌贼研究院"}</div>
        <h3>暂无交付报告</h3>
        <p>尚未接入任务交付记录。工作区回执仅记录实验室操作。</p>
        {pending && <><span className="status pending"><Ink name="clock" />{expired ? "确认已过期" : "待院长确认"}</span>
          <p>{pending.summary}</p>
          {inventory && <>
            <h4>导入范围 · {inventory.sourceName}</h4>
            <small>拟纳入 {inventory.files.length} 项，排除 {inventory.skipped.length} 项。各显示前八项，完整清单可在对话中分段查看。</small>
            <div className="scroll" tabIndex={0} aria-label="导入清单摘要">
              <table><thead><tr><th>范围</th><th>相对路径</th><th>字节或原因</th></tr></thead>
                <tbody>
                  {inventory.files.slice(0,8).map(f => <tr key={"in/"+f.path}>
                    <td>纳入</td><td>{f.path}</td><td>{f.size}</td></tr>)}
                  {inventory.skipped.slice(0,8).map(f => <tr key={"out/"+f.path}>
                    <td>排除</td><td>{f.path}</td><td>{f.reason}</td></tr>)}
                </tbody>
              </table>
            </div>
          </>}
          <small>以知墨对话中的最新确认请求为准。</small></>}
        {records.length > 0 && <h4>本次会话的工作区回执</h4>}
        {records.slice().reverse().map(m => <button key={m.id} className="reportlink"
          onClick={() => open({page:"receipt",receipt:m})}>
          <span className="papericon"><Ink name="sheet" /></span>
          <span><strong>{m.body.slice(0,60)}{m.body.length > 60 && "…"}</strong><small>{date(m)}</small></span>
          <Ink name="right" /></button>)}
      </>}
      {page === "receipt" && receipt && <>
        <div className="meta"><Ink name="report" />{date(receipt)}</div>
        <h3>{snapshot?.activeWorkspace?.displayName ?? "乌贼研究院"}</h3>
        <MessageText body={receipt.body} />
        <button className="reportlink" onClick={() => open({ page:"evidence", receipt })}>
          <span className="papericon"><Ink name="sheet" /></span>
          <span><strong>原始证据</strong><small>核对回执原文和消息来源</small></span><Ink name="right" />
        </button>
        <small>回执只说明当次操作结果。发起工作或确认范围，请回到知墨对话。</small>
      </>}
      {page === "evidence" && receipt && <>
        <span className="status"><Ink name="lock" />工作区回执原文</span>
        <h4>{date(receipt)}</h4>
        <p className="raw">{receipt.body}</p>
        <div className="scroll" tabIndex={0}><table><tbody>
          <tr><th>来源</th><td>{receipt.origin}</td></tr>
          <tr><th>会话</th><td>{receipt.threadId}</td></tr>
          <tr><th>消息</th><td>{receipt.id}</td></tr>
        </tbody></table></div>
        <small>原文来自当前工作区对话，不代表独立核验或授权。</small>
      </>}
      {page === "info" && <>
        <h3>{snapshot?.activeWorkspace?.displayName ?? "乌贼研究院"}</h3>
        <p>{snapshot ? "知墨可以协助查看、创建、导入与切换实验室。请在对话中确认操作，结果以工作区回执为准。" :
          "当前为本地演示，所有回复均为模拟，不连接工作区。"}</p>
        <p>员工动作与状态为模拟。研发员和审查员只在各自对话中模拟回复。草稿和阅读位置仅保留到本次窗口关闭或刷新。</p>
        <p>顶栏盾牌可中断本地演示。静观时按 Esc 返回，不会中断对话。</p>
      </>}
      {page === "stop" && <>
        <span className="status"><Ink name="stop" />已中断本地演示交互</span>
        <p>已取消等待中的模拟回复，并通知听雨轩结束当前猫咪互动。</p>
        <p>此处无法撤回工作区操作或停止外部任务。已发出的请求仍以实际回执为准。</p>
      </>}
      <div className="foot">
        {(page === "evidence" || page === "receipt") && <>
          <button onClick={() => open({page:"board"})}><Ink name="board" />院内黑板</button>
          <button onClick={() => open({page:"letter"})}><Ink name="letter" />院内信笺</button>
        </>}
        <button onClick={close}><Ink name="return" />{stack.length > 1 || receipt ? "返回原对话" : "回到院内"}</button>
      </div>
    </div>
  </dialog>;
}
