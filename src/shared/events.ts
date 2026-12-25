export type SessionSource = "demo" | "codex";

export type TaskResult = "passed" | "failed" | "unknown";

export interface SessionEventBase {
  readonly source: SessionSource;
  readonly agentId: string;
  readonly sessionId: string;
  readonly seq: number;
  readonly timestamp: number;
}

export type SessionEvent = SessionEventBase &
  (
    | {
        readonly type: "agent.task.started";
        readonly turnId: string;
      }
    | {
        readonly type: "agent.confirmation.requested";
        readonly turnId: string;
      }
    | {
        readonly type: "agent.task.resumed";
        readonly turnId: string;
      }
    | {
        readonly type: "agent.task.finished";
        readonly turnId: string;
        readonly result: TaskResult;
      }
    | {
        readonly type: "agent.activity.observed";
      }
    | {
        readonly type: "agent.signal.lost";
      }
  );

export interface SessionEventSource {
  readonly source: SessionSource;
  start(emit: (event: SessionEvent) => void): () => void;
}
