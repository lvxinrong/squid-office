import { useEffect, useRef, useState } from "react";
import type { ConversationMessage } from "../../../shared/conversation";
import type { EmployeeId } from "../../../shared/world";
import { initialThreads, nextMessageId, REPLIES, REPLY_DELAY_MS, threadIdOf } from "./conversationText";

interface Thread {
  draft: string;
  revision: number;
  messages: readonly ConversationMessage[];
  seen?: string;
  error?: string;
}
const empty: Thread = { draft: "", revision: 0, messages: [] };
export type Position = { top: number; atBottom: boolean; left: number[]; start: number; end: number };

// One session lifetime. Async completions always capture the originating thread key.
export function useOfficeThreads(workspaceId: string, send: (text: string) => Promise<boolean>) {
  const [threads, set] = useState<Record<string, Thread>>(() => ({
    "demo/assistant": { ...empty, messages: initialThreads().assistant }
  }));
  const [positions] = useState(() => new Map<string, Position>());
  const pending = useRef(new Set<number>());
  const sending = useRef(new Set<string>());
  useEffect(() => {
    const timers = pending.current;
    return () => { timers.forEach(id => clearTimeout(id)); timers.clear(); };
  }, []);
  function interrupt() {
    pending.current.forEach(id => clearTimeout(id));
    pending.current.clear();
  }
  function forEmployee(id: EmployeeId, records?: readonly ConversationMessage[]) {
    const key = workspaceId + "/" + id;
    const item = threads[key] ?? empty;
    const messages = records ?? item.messages;
    const last = messages.at(-1);
    const unread = last && last.sender !== "director" && last.id !== item.seen &&
      last.id !== "workspace-welcome" && last.id !== "local-welcome";
    function update(change: (old: Thread) => Thread) {
      set(all => {
        const old = all[key] ?? empty;
        const next = change(old);
        return old === next ? all : { ...all, [key]: next };
      });
    }
    function edit(draft: string) {
      update(old => ({ ...old, draft, revision: old.revision + 1, error: undefined }));
    }
    async function submit() {
      const body = item.draft.trim();
      if (!body || sending.current.has(key)) return;
      if (records) {
        sending.current.add(key);
        try {
          if (await send(body)) {
            update(old => old.revision === item.revision ? { ...old, draft: "", error: undefined } : old);
          } else {
            update(old => ({ ...old, error: "未完成，请核对回执。草稿已保留。" }));
          }
        } catch {
          update(old => ({ ...old, error: "未能取得回执，草稿已保留。" }));
        } finally { sending.current.delete(key); }
        return;
      }
      const local = (sender: EmployeeId | "director", text: string): ConversationMessage => ({
        id: nextMessageId(), threadId: threadIdOf(id), sender, body: text, sentAt: Date.now(), delivery: "sent"
      });
      const question = local("director", body);
      update(old => ({ ...old, draft: "", messages: [...old.messages, question] }));
      const options = REPLIES[id];
      const text = options[messages.filter(m => m.sender === id).length % options.length]!;
      const timer = window.setTimeout(() => {
        pending.current.delete(timer);
        const reply = local(id, text);
        update(old => ({ ...old, messages: [...old.messages, reply] }));
      }, REPLY_DELAY_MS);
      pending.current.add(timer);
    }
    return { key, messages, draft: item.draft, edit, submit, error: item.error, unread,
      markRead: () => update(old => old.seen === last?.id ? old : { ...old, seen: last?.id }),
      positions };
  }
  return { forEmployee, interrupt };
}

export type DeskThread = ReturnType<ReturnType<typeof useOfficeThreads>["forEmployee"]>;
