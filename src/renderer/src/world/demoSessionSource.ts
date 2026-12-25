import type { SessionEvent, SessionEventSource } from "../../../shared/events";
import type { EmployeeId } from "../../../shared/world";
import { mixSeed, nextRandom, normalizeSeed } from "./random";
import {
  systemScheduler,
  type CancelScheduled,
  type WorldScheduler
} from "./scheduler";

/**
 * Deterministic demo SessionEventSource.
 *
 * It only emits SessionEvent values through the supplied `emit` callback. It
 * never touches React, Pixi, the world reducer or the cat. Each employee has
 * an independent chain, RNG stream, turn counter and seq counter. A pattern
 * rotation covers starts, waiting-for-confirmation (with an activity signal
 * that must not clear it), resumes, finishes, a lost signal and rest periods.
 *
 * `seq` and counters continue across stop()/start() on the same source so the
 * reducer will not reject the first event after a restart as a duplicate.
 * Create a fresh source for a fresh replay.
 */

export interface DemoSessionSourceOptions {
  readonly seed?: number;
  readonly scheduler?: WorldScheduler;
}

type DemoPattern = "confirm" | "steady" | "signal" | "failed";

type DemoStepKind =
  | "started"
  | "confirmation"
  | "resumed"
  | "finished-passed"
  | "finished-failed"
  | "observed"
  | "lost";

interface DemoStep {
  readonly kind: DemoStepKind;
  /** Delay in ms since the previous step. */
  readonly delayMs: number;
}

interface DemoPlan {
  readonly employeeId: EmployeeId;
  readonly sessionId: string;
  readonly patterns: readonly DemoPattern[];
  readonly firstDelayMinMs: number;
  readonly firstDelayMaxMs: number;
}

interface DemoScript extends DemoPlan {
  readonly agentId: string;
  rngState: number;
  seq: number;
  turnSeq: number;
  patternCursor: number;
  timer: CancelScheduled | null;
}

const DEMO_EMPLOYEE_PLANS: readonly DemoPlan[] = [
  {
    employeeId: "assistant",
    sessionId: "demo-session-assistant",
    patterns: ["confirm", "steady", "failed", "signal"],
    firstDelayMinMs: 900,
    firstDelayMaxMs: 1_600
  },
  {
    employeeId: "researcher",
    sessionId: "demo-session-researcher",
    patterns: ["steady", "failed", "confirm", "signal"],
    firstDelayMinMs: 2_300,
    firstDelayMaxMs: 3_300
  },
  {
    employeeId: "reviewer",
    sessionId: "demo-session-reviewer",
    patterns: ["signal", "confirm", "steady", "failed"],
    firstDelayMinMs: 3_600,
    firstDelayMaxMs: 4_700
  }
];

const DEMO_SEED_SALT = 0x44454d4f;
const REST_MIN_MS = 5_500;
const REST_MAX_MS = 9_000;

function drawRange(script: DemoScript, min: number, max: number): number {
  const step = nextRandom(script.rngState);
  script.rngState = step.state;
  return Math.round(min + step.value * (max - min));
}

/** Turn plan for one pattern; the first step is always "started" at delay 0. */
function buildTurnSteps(pattern: DemoPattern, script: DemoScript): DemoStep[] {
  const started: DemoStep = { kind: "started", delayMs: 0 };

  switch (pattern) {
    case "steady": {
      const work = drawRange(script, 6_000, 10_000);
      const observedAt = drawRange(script, 1_800, Math.max(1_800, work - 1_800));
      return [
        started,
        { kind: "observed", delayMs: observedAt },
        { kind: "finished-passed", delayMs: work - observedAt }
      ];
    }

    case "confirm": {
      const work1 = drawRange(script, 4_500, 7_500);
      const wait = drawRange(script, 2_500, 4_500);
      const work2 = drawRange(script, 3_500, 6_000);
      // An activity signal arrives while the confirmation is pending. The
      // reducer must keep the waiting state and only refresh its activity time.
      const observedAt = drawRange(script, 800, Math.max(800, wait - 800));
      return [
        started,
        { kind: "confirmation", delayMs: work1 },
        { kind: "observed", delayMs: observedAt },
        { kind: "resumed", delayMs: wait - observedAt },
        { kind: "finished-passed", delayMs: work2 }
      ];
    }

    case "signal": {
      const work1 = drawRange(script, 3_500, 6_500);
      const gap = drawRange(script, 2_000, 3_800);
      const work2 = drawRange(script, 2_800, 5_500);
      return [
        started,
        { kind: "lost", delayMs: work1 },
        { kind: "resumed", delayMs: gap },
        { kind: "finished-passed", delayMs: work2 }
      ];
    }

    case "failed": {
      const work = drawRange(script, 5_000, 9_000);
      return [started, { kind: "finished-failed", delayMs: work }];
    }
  }
}

function createEventForStep(
  script: DemoScript,
  turnId: string,
  kind: DemoStepKind,
  timestamp: number
): SessionEvent {
  const seq = script.seq;
  script.seq += 1;
  const base = {
    source: "demo" as const,
    agentId: script.agentId,
    sessionId: script.sessionId,
    seq,
    timestamp
  };

  switch (kind) {
    case "started":
      return { ...base, type: "agent.task.started", turnId };
    case "confirmation":
      return { ...base, type: "agent.confirmation.requested", turnId };
    case "resumed":
      return { ...base, type: "agent.task.resumed", turnId };
    case "finished-passed":
      return { ...base, type: "agent.task.finished", turnId, result: "passed" };
    case "finished-failed":
      return { ...base, type: "agent.task.finished", turnId, result: "failed" };
    case "observed":
      return { ...base, type: "agent.activity.observed" };
    case "lost":
      return { ...base, type: "agent.signal.lost" };
  }
}

export function createDemoSessionSource(
  options: DemoSessionSourceOptions = {}
): SessionEventSource {
  const seed = normalizeSeed(options.seed);
  const scheduler = options.scheduler ?? systemScheduler;
  const scripts: DemoScript[] = DEMO_EMPLOYEE_PLANS.map((plan, index) => ({
    ...plan,
    agentId: plan.employeeId,
    rngState: mixSeed(seed, DEMO_SEED_SALT + index),
    seq: 1,
    turnSeq: 0,
    patternCursor: 0,
    timer: null
  }));

  let activeRun = 0;
  let runCounter = 0;

  const stopRun = (runId: number): void => {
    if (activeRun !== runId) return;
    activeRun = 0;
    for (const script of scripts) {
      if (script.timer !== null) {
        script.timer();
        script.timer = null;
      }
    }
  };

  return {
    source: "demo",
    start(emit) {
      if (activeRun !== 0) stopRun(activeRun);
      runCounter += 1;
      const runId = runCounter;
      activeRun = runId;

      const isActive = (): boolean => activeRun === runId;

      const arm = (script: DemoScript, delayMs: number, action: () => void): void => {
        if (script.timer !== null) {
          script.timer();
          script.timer = null;
        }
        script.timer = scheduler.setTimeout(() => {
          if (!isActive()) return;
          script.timer = null;
          action();
        }, Math.max(0, delayMs));
      };

      function emitAndContinue(
        script: DemoScript,
        turnId: string,
        steps: readonly DemoStep[],
        index: number
      ): void {
        if (!isActive()) return;
        const step = steps[index];
        if (step === undefined) return;
        emit(createEventForStep(script, turnId, step.kind, scheduler.now()));

        const next = steps[index + 1];
        if (next !== undefined) {
          arm(script, next.delayMs, () =>
            emitAndContinue(script, turnId, steps, index + 1)
          );
        } else {
          const restMs = drawRange(script, REST_MIN_MS, REST_MAX_MS);
          arm(script, restMs, () => beginTurn(script));
        }
      }

      function beginTurn(script: DemoScript): void {
        if (!isActive()) return;
        script.turnSeq += 1;
        const turnId = `demo-${script.employeeId}-turn-${script.turnSeq}`;
        const pattern = script.patterns[script.patternCursor % script.patterns.length];
        script.patternCursor += 1;
        if (pattern === undefined) return;
        const steps = buildTurnSteps(pattern, script);
        emitAndContinue(script, turnId, steps, 0);
      }

      for (const script of scripts) {
        const delay = drawRange(script, script.firstDelayMinMs, script.firstDelayMaxMs);
        arm(script, delay, () => beginTurn(script));
      }

      return () => stopRun(runId);
    }
  };
}
