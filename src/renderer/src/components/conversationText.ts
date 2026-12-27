import type { ConversationMessage } from "../../../shared/conversation";
import type { EmployeeActivity, EmployeeId } from "../../../shared/world";

type Threads = Record<EmployeeId, ConversationMessage[]>;

const WELCOME_ID = "local-welcome";
/** 模拟回复的延迟（毫秒）：只影响本线程，不弹窗、不发声。 */
export const REPLY_DELAY_MS = 700;
const WELCOME_BODY =
  "院长您好，我是院长助理。研究院刚成立，我负责把您的想法整理成清楚的目标和验收方式，再协调研发员和审查员。今天想从哪件事开始？";

export const ACTIVITY_LABEL: Readonly<Record<EmployeeActivity, string>> = {
  idle: "空闲",
  walking: "走动中",
  working: "工作中",
  waiting: "等待确认",
  resting: "休息",
  unknown: "状态未知"
};

export const EMPTY_HINT: Readonly<Record<EmployeeId, string>> = {
  assistant: "助理暂时没有消息。",
  researcher: "这里还没有对话。研发员只回答你在这里提出的问题。",
  reviewer: "这里还没有对话。审查员只回答你在这里提出的问题。"
};

/** 模拟回复：只在被提问的线程里出现，不改变任何任务状态。 */
export const REPLIES: Readonly<Record<EmployeeId, readonly string[]>> = {
  assistant: [
    "收到。我先把这件事记下来，等你确认范围和验收方式，再决定要不要往下走。",
    "明白了。我会把它整理成清楚的目标，再回来问你要不要开工。"
  ],
  researcher: [
    "看到了。我只在这个对话里回答，不会自己改动范围。",
    "明白。动手之前我会先确认基准版本和验收方式。"
  ],
  reviewer: [
    "收到。我会按你给的范围独立复查，有问题把复现步骤写在这里。",
    "明白。审查结论会附上版本和证据，不通过就退回研发。"
  ]
};

let messageSequence = 0;

export function nextMessageId(): string {
  messageSequence += 1;
  return "local-" + messageSequence;
}

export function threadIdOf(employeeId: EmployeeId): string {
  return "thread-" + employeeId;
}

/** 只有助理有模拟欢迎语；研发员和审查员被选中时不主动问候。 */
export function initialThreads(): Threads {
  return {
    assistant: [
      {
        id: WELCOME_ID,
        threadId: threadIdOf("assistant"),
        sender: "assistant",
        body: WELCOME_BODY,
        sentAt: Date.now(),
        delivery: "sent"
      }
    ],
    researcher: [],
    reviewer: []
  };
}

export function formatTime(sentAt: number): string {
  const date = new Date(sentAt);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return hours + ":" + minutes;
}

export function metaOf(message: ConversationMessage): string {
  const time = formatTime(message.sentAt);
  if (message.sender === "director") {
    return time + " · 仅本地记录";
  }
  if (message.id === WELCOME_ID) {
    return time + " · 模拟欢迎语";
  }
  if (message.origin === "workspace-receipt") {
    return time + " · 工作区回执";
  }
  return time + " · 模拟回复";
}
