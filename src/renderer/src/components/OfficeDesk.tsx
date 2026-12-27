import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { EMPLOYEE_IDS, type EmployeeId } from "../../../shared/world";
import type { ConversationPanelProps, WorkspaceConversationProps } from "../contracts";
import type { WorkspaceConversationSnapshot } from "../workspaces/conversationController";
import type { Controls } from "../scene/tingyu/studio";
import type { Visit } from "../scene/tavern/visit";
import { Dialogue, TeaRail } from "../scene/tavern/Table";
import { Observatory } from "../scene/tingyu/Observatory";
import { portraitUrl } from "../scene/portraits";
import { Crest, Ink } from "./Ink";
import { OfficeRecords, type RecordPage } from "./OfficeRecords";
import { useOfficeThreads } from "./useOfficeThreads";
import { ChatPane } from "./ChatPane";
import { ACTIVITY_LABEL } from "./conversationText";

type Props = Omit<ConversationPanelProps,"workspaceConversation"> & Pick<WorkspaceConversationProps,"onSendMessage"> & {
  visit?: Visit;
  now: Date; controls: Controls | null; children: ReactNode;
  snapshot?: WorkspaceConversationSnapshot; restoreFailed: boolean;
};

export function OfficeDesk({ children, visit, now, controls, snapshot, world, activeEmployeeId: active,
  collapsed, onCollapsedChange: fold, onSelectEmployee: select, onSendMessage, restoreFailed }: Props) {
  const [theme, setTheme] = useState<"ink" | "paper">("ink");
  const [quiet, watch] = useState(false);
  const [record, open] = useState<(RecordPage & { context: string }) | null>(null);
  const context = snapshot ? snapshot.activeWorkspace?.workspaceId ?? "root" : "demo";
  const { forEmployee, interrupt } = useOfficeThreads(context, onSendMessage);
  const thread = (id: EmployeeId) => forEmployee(id, id === "assistant" ? snapshot?.messages : undefined);
  const current = thread(active);
  const selected = useRef<HTMLButtonElement>(null);
  const busy = !!snapshot && !restoreFailed && (!snapshot.restored || snapshot.busy);
  const workspace = !!snapshot && active === "assistant";
  const show = (page: RecordPage) => open({ ...page, context });
  const workspaceName = snapshot?.activeWorkspace?.displayName;
  const covered = record?.context === context;
  // No document from a former laboratory may reappear on a later switch.
  useLayoutEffect(() => { open(null); }, [context]);

  const down = !!visit?.down;
  const stairs = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const wasDown = useRef(false);
  useLayoutEffect(() => {
    if (down !== wasDown.current) {
      const target = !down && origin.current?.isConnected ? origin.current : stairs.current;
      target?.focus({ preventScroll: true });
      if (!down) origin.current = null;
      wasDown.current = down;
    }
  }, [down]);
  useEffect(() => {
    if (!visit || quiet || covered || (!down && !visit.loading)) return;
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.repeat || e.isComposing || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      visit?.leave();
    }
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [down, quiet, covered, visit, visit?.loading]);

  function status(id: EmployeeId) {
    if (id === "assistant" && snapshot) {
      if (restoreFailed) return "恢复失败";
      if (busy) return snapshot.restored ? "处理中" : "恢复中";
      if (snapshot.pending && snapshot.pending.expiresAt > now.getTime()) return "等待确认";
    }
    return ACTIVITY_LABEL[world.employees[id].activity];
  }

  return <div className={"office-shell" + (down ? " below" : "") + (collapsed ? " collapsed" : "") + (quiet ? " ty-quiet" : "")}
    data-theme={theme}>
    <header id="bar">
      <div className="brand"><Crest /><h1>乌贼研究院</h1>
        {workspaceName && <span className="workspace" title={workspaceName}>{workspaceName}</span>}</div>
      <nav aria-label="院内导航">
        <button aria-current="page" onClick={() => { fold(false); selected.current?.focus({preventScroll:true}); }}><Ink name="hall" />院内</button>
        <button onClick={() => show({page:"board"})}><Ink name="board" />黑板</button>
        <button onClick={() => show({page:"letter"})}><Ink name="letter" />信笺</button>
        <button onClick={() => show({page:"report"})}><Ink name="report" />交付报告</button>
        {visit && <button className="pass" ref={stairs} disabled={!controls}
          aria-busy={visit.loading} aria-current={down ? "page" : undefined}
          onPointerDown={() => {
            const el = document.activeElement;
            if (!down && !visit.loading) origin.current = el instanceof HTMLElement && el.closest("#chat") ? el : stairs.current;
          }}
          onClick={() => {
            if (down || visit.loading) visit.leave();
            else void visit.enter();
          }}>
          <Ink name={down ? "back" : "down"} />
          {down ? "回听雨轩" : visit.loading ? "取消下楼" : visit.failed ? "重试下楼" : "下楼喝茶"}
        </button>}
      </nav>
      <div className="cluster">
        <button className="local" onClick={() => show({page:"info"})}><Ink name="info" size={16} />
          {snapshot ? "工作区 · 模拟员工" : "本地演示"}</button>
        <div className="switch" role="group" aria-label="界面主题">
          {(["paper","ink"] as const).map(t => {
            const label = t === "paper" ? "纸白与松绿" : "墨蓝与灯金";
            return <button key={t} id={t} title={label} aria-label={label} aria-pressed={theme === t}
              onClick={() => setTheme(t)}><Ink name={t === "paper" ? "sun" : "moon"} /></button>;
          })}
        </div>
        <button id="stop" aria-label="安全中断" title="中断本地模拟回复和猫咪互动"
          onClick={() => { interrupt(); controls?.interrupt(); if (down || visit?.loading) visit?.leave(); show({page:"stop"}); }}>
          <Ink name="stop" /><span>中断</span></button>
      </div>
    </header>
    <main className="office-shell__body">
      <section className="room">
        <div id="stage" className="office-shell__stage">
          {children}
          {down && <Dialogue trip={visit!} />}
          <Observatory visit={visit} controls={controls} now={now} quiet={quiet} onWatch={watch} />
          <button className="glass" id="expand" onClick={() => fold(false)} aria-label="展开对话"><Ink name="chat" />展开对话</button>
        </div>
        {down && <TeaRail trip={visit!} />}
        <div id="roster" role="group" aria-label="员工">
          {EMPLOYEE_IDS.map((id,i) => {
            const person = world.employees[id], avatar = portraitUrl(id), state = status(id);
            return <button key={id} ref={active === id ? selected : undefined} data-person={i}
              className="person conversation-panel__member" aria-pressed={active === id}
              aria-current={active === id ? "true" : undefined} title={person.displayName + " · " + person.title}
              onClick={() => select(id)}>
              <span className="portrait">{avatar && <img src={avatar} alt="" />}</span>
              <span><span className="name">{person.displayName}{thread(id).unread && <span className="unread">未读</span>}</span>
                <span className="sub"><Ink name={state.includes("确认") ? "clock" : "leaf"} size={14} />{state}</span>
              </span>
            </button>;
          })}
        </div>
      </section>
      <ChatPane key={current.key} thread={current} person={world.employees[active]} status={status(active)}
        visible={!down && !quiet && !collapsed} covered={covered} workspace={workspace} busy={workspace && busy}
        failed={workspace && restoreFailed} fold={() => { fold(true); selected.current?.focus({preventScroll:true}); }}
        report={receipt => show({page:"receipt",receipt})} />
    </main>
    {covered && <OfficeRecords first={record} snapshot={snapshot} close={() => open(null)} />}
  </div>;
}
