import type { EmployeeId } from "./world";

export type ConversationSender = "director" | EmployeeId;

export type MessageDelivery = "pending" | "sent" | "failed";

export interface ConversationMessage {
  readonly id: string;
  readonly threadId: string;
  readonly sender: ConversationSender;
  readonly body: string;
  readonly sentAt: number;
  readonly delivery: MessageDelivery;
  readonly origin?: "workspace-receipt";
}

export interface ConversationThread {
  readonly employeeId: EmployeeId;
  readonly messages: readonly ConversationMessage[];
}

export type ConversationThreads = Readonly<
  Record<EmployeeId, ConversationThread>
>;
