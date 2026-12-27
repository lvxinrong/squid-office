import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { EmployeeId } from "../../shared/world";
import "./styles/tingyu-desk.css";
import { OfficeDesk } from "./components/OfficeDesk";
import { OfficeStage } from "./components/OfficeStage";
import type { Controls } from "./scene/tingyu/studio";
import { floors } from "./scene/tavern/floors";
import { Visit } from "./scene/tavern/visit";
import { createDemoWorld } from "./world/createDemoWorld";
import { WorkspaceConversationController } from "./workspaces/conversationController";

export default function App() {
  const [controls, connect] = useState<Controls|null>(null);
  const [visit] = useState(() => new Visit());
  useSyncExternalStore(visit.subscribe, visit.read);
  const [createOfficeScene] = useState(() => floors(visit, connect));
  const [world] = useState(() => createDemoWorld());
  const [workspaceConversation] = useState(
    () =>
      new WorkspaceConversationController({
        gateway: window.squidOffice?.workspaces
      })
  );
  const snapshot = useSyncExternalStore(world.subscribe, world.getSnapshot);
  // Presentation only. Keep simulation profiles and the legacy capture fixture intact.
  const panelWorld = useMemo(() => ({
    ...snapshot,
    employees: {
      ...snapshot.employees,
      assistant: { ...snapshot.employees.assistant, displayName: "知墨", title: "院长助理" }
    }
  }), [snapshot]);
  const workspaceSnapshot = useSyncExternalStore(
    workspaceConversation.subscribe,
    workspaceConversation.getSnapshot
  );
  useEffect(() => {
    controls?.interrupt();
  }, [controls, workspaceSnapshot.activeWorkspace?.workspaceId]);
  const [activeEmployeeId, setActiveEmployeeId] =
    useState<EmployeeId>("assistant");
  const [collapsed, setCollapsed] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    world.start();
    return () => world.stop();
  }, [world]);

  const [restoreFailed, setRestoreFailed] = useState(false);
  useEffect(() => {
    if (window.squidOffice) void workspaceConversation.restore().catch(() => setRestoreFailed(true));
  }, [workspaceConversation]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const selectEmployee = useCallback((employeeId: EmployeeId) => {
    setActiveEmployeeId(employeeId);
    setCollapsed(false);
  }, []);

  const sendWorkspaceMessage = useCallback(
    (body: string) => workspaceConversation.sendMessage(body),
    [workspaceConversation]
  );

  return (
    <OfficeDesk
      visit={visit}
      controls={controls}
      now={now}
      world={panelWorld}
      activeEmployeeId={activeEmployeeId}
      collapsed={collapsed}
      onCollapsedChange={setCollapsed}
      onSelectEmployee={selectEmployee}
      snapshot={window.squidOffice ? workspaceSnapshot : undefined}
      restoreFailed={restoreFailed}
      onSendMessage={sendWorkspaceMessage}
    >
      <OfficeStage
        snapshot={snapshot}
        selectedEmployeeId={activeEmployeeId}
        onSelectEmployee={selectEmployee}
        createScene={createOfficeScene}
      />
    </OfficeDesk>
  );
}
