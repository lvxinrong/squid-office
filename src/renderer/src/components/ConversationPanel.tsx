// 旧场景截图夹具保留原布局。正式入口使用 OfficeDesk 与 ChatPane。
//
// 面板只负责把对话画出来：切换员工上下文、展开收起、自然语言输入。
// 这里没有命令、派工、审批或升级入口。线程是组件内的本地模拟记录，
// 真实会话接入后由技术负责人把线程换成来自主进程的数据。

import { useEffect, useRef, useState } from "react";
import type { ConversationMessage } from "../../../shared/conversation";
import type { EmployeeActivity, EmployeeId } from "../../../shared/world";
import { EMPLOYEE_IDS } from "../../../shared/world";
import type { ConversationPanelProps } from "../contracts";
import { brandIconUrl, portraitUrl } from "../scene/portraits";

import { REPLY_DELAY_MS, ACTIVITY_LABEL, EMPTY_HINT, REPLIES, nextMessageId, threadIdOf, initialThreads, metaOf } from "./conversationText";

type Threads = Record<EmployeeId, ConversationMessage[]>;
type Drafts = Record<EmployeeId, string>;
/** 输入框最多长到的高度（像素）。 */
const INPUT_MAX_HEIGHT = 160;

const ACTIVITY_DOT: Readonly<Record<EmployeeActivity, string>> = {
  idle: "",
  walking: " conversation-panel__dot--walking",
  working: " conversation-panel__dot--working",
  waiting: " conversation-panel__dot--waiting",
  resting: "",
  unknown: " conversation-panel__dot--unknown"
};

function emptyDrafts(): Drafts {
  return { assistant: "", researcher: "", reviewer: "" };
}

export function ConversationPanel({
  world,
  activeEmployeeId,
  collapsed,
  onCollapsedChange,
  onSelectEmployee,
  workspaceConversation
}: ConversationPanelProps) {
  const [threads, setThreads] = useState<Threads>(initialThreads);
  const [drafts, setDrafts] = useState<Drafts>(emptyDrafts);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // 还在等待的模拟回复定时器；触发后立刻从集合里删掉，卸载时只清理剩下的。
  const timersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const activeEmployee = world.employees[activeEmployeeId];
  const workspaceActive =
    activeEmployeeId === "assistant" && workspaceConversation !== undefined;
  const messages = workspaceActive
    ? workspaceConversation.messages
    : (threads[activeEmployeeId] ?? []);
  const workspaceBusy = workspaceActive ? workspaceConversation.busy : false;
  const draft = drafts[activeEmployeeId] ?? "";

  // 新消息、切换上下文和重新展开时回到最新一条。
  useEffect(() => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [activeEmployeeId, messages.length, collapsed]);

  // 输入框随内容长高，到上限后内部滚动。
  useEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, INPUT_MAX_HEIGHT) + "px";
  }, [draft, activeEmployeeId, collapsed]);

  const send = (employeeId: EmployeeId): void => {
    const body = (drafts[employeeId] ?? "").trim();
    if (body.length === 0 || workspaceBusy) {
      return;
    }
    if (employeeId === "assistant" && workspaceConversation) {
      void workspaceConversation.onSendMessage(body).then((accepted) => {
        if (!accepted) return;
        setDrafts((previous) => ({
          ...previous,
          [employeeId]:
            (previous[employeeId] ?? "").trim() === body ? "" : previous[employeeId]
        }));
      });
      return;
    }
    const message: ConversationMessage = {
      id: nextMessageId(),
      threadId: threadIdOf(employeeId),
      sender: "director",
      body,
      sentAt: Date.now(),
      delivery: "pending"
    };
    setThreads((previous) => ({
      ...previous,
      [employeeId]: [...(previous[employeeId] ?? []), message]
    }));
    setDrafts((previous) => ({ ...previous, [employeeId]: "" }));

    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      setThreads((previous) => {
        const list = previous[employeeId] ?? [];
        const options = REPLIES[employeeId];
        const replyCount = list.filter((item) => item.sender === employeeId).length;
        const reply: ConversationMessage = {
          id: nextMessageId(),
          threadId: threadIdOf(employeeId),
          sender: employeeId,
          body: options[replyCount % options.length] ?? "",
          sentAt: Date.now(),
          delivery: "sent"
        };
        return { ...previous, [employeeId]: [...list, reply] };
      });
    }, REPLY_DELAY_MS);
    timersRef.current.add(timer);
  };

  const mark = brandIconUrl();
  const activeName = activeEmployee ? activeEmployee.displayName : "员工";

  return (
    <aside
      className={
        collapsed
          ? "conversation-panel conversation-panel--collapsed"
          : "conversation-panel"
      }
      aria-label="对话"
    >
      <header className="conversation-panel__header">
        {mark ? (
          <img className="conversation-panel__mark" src={mark} alt="" width={20} height={20} />
        ) : null}
        <div className="conversation-panel__heading">
          <span className="conversation-panel__title">对话</span>
          <span className="conversation-panel__context">{activeName}</span>
        </div>
        <button
          type="button"
          className="conversation-panel__toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed ? "展开对话" : "收起对话"}
          title={collapsed ? "展开对话" : "收起对话"}
          onClick={() => onCollapsedChange(!collapsed)}
        >
          <svg className="conversation-panel__chevron" viewBox="0 0 16 16" aria-hidden="true">
            <path d={collapsed ? "M10 3.5 5.5 8l4.5 4.5" : "M6 3.5 10.5 8 6 12.5"} />
          </svg>
        </button>
      </header>

      <div className="conversation-panel__roster">
        {EMPLOYEE_IDS.map((id) => {
          const employee = world.employees[id];
          if (!employee) {
            return null;
          }
          const portrait = portraitUrl(id);
          const active = id === activeEmployeeId;
          return (
            <button
              key={id}
              type="button"
              className={
                active
                  ? "conversation-panel__member conversation-panel__member--active"
                  : "conversation-panel__member"
              }
              aria-current={active ? "true" : undefined}
              title={employee.displayName + " · " + employee.title}
              aria-label={collapsed ? employee.displayName : undefined}
              onClick={() => {
                onSelectEmployee(id);
                if (collapsed) {
                  onCollapsedChange(false);
                }
              }}
            >
              {portrait ? (
                <img
                  className="conversation-panel__avatar"
                  src={portrait}
                  alt=""
                  width={48}
                  height={48}
                />
              ) : (
                <span className="conversation-panel__avatar conversation-panel__avatar-fallback">
                  {employee.displayName.slice(0, 1)}
                </span>
              )}
              <span className="conversation-panel__member-text">
                <span className="conversation-panel__member-name">{employee.displayName}</span>
                <span className="conversation-panel__member-title">{employee.title}</span>
              </span>
              <span className="conversation-panel__member-state">
                <span className={"conversation-panel__dot" + ACTIVITY_DOT[employee.activity]} />
                {ACTIVITY_LABEL[employee.activity]}
              </span>
            </button>
          );
        })}
      </div>

      <div
        className="conversation-panel__messages"
        ref={listRef}
        role="log"
        aria-live="polite"
        aria-label={"与" + activeName + "的对话"}
      >
        {messages.length === 0 ? (
          <p className="conversation-panel__empty">{EMPTY_HINT[activeEmployeeId]}</p>
        ) : (
          messages.map((message) => {
            const fromDirector = message.sender === "director";
            const portrait = fromDirector ? null : portraitUrl(message.sender);
            return (
              <div
                key={message.id}
                className={
                  fromDirector
                    ? "conversation-panel__message conversation-panel__message--director"
                    : "conversation-panel__message"
                }
              >
                {portrait ? (
                  <img
                    className="conversation-panel__avatar conversation-panel__avatar--small"
                    src={portrait}
                    alt=""
                    width={24}
                    height={24}
                  />
                ) : null}
                <div className="conversation-panel__body">
                  <div className="conversation-panel__bubble">{message.body}</div>
                  <div className="conversation-panel__meta">{metaOf(message)}</div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="conversation-panel__composer">
        <textarea
          ref={inputRef}
          className="conversation-panel__input"
          value={draft}
          rows={2}
          placeholder={"对" + activeName + "说点什么…"}
          aria-label="消息输入"
          onChange={(event) => {
            const value = event.target.value;
            setDrafts((previous) => ({ ...previous, [activeEmployeeId]: value }));
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) {
              return;
            }
            // 输入法组字期间按回车只是上屏候选词，不能发送。
            if (event.nativeEvent.isComposing || event.keyCode === 229) {
              return;
            }
            event.preventDefault();
            send(activeEmployeeId);
          }}
        />
        <div className="conversation-panel__composer-row">
          <span className="conversation-panel__hint">
            {workspaceActive ? "工作区操作以主进程回执为准。" : "演示环境：不会真正派工。"}
          </span>
          <button
            type="button"
            className="conversation-panel__send"
            disabled={workspaceBusy || draft.trim().length === 0}
            onClick={() => send(activeEmployeeId)}
          >
            发送
          </button>
        </div>
      </div>
    </aside>
  );
}
