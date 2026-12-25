import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { EmployeeId } from "../../shared/world";
import { EMPLOYEE_IDS } from "../../shared/world";
import { ConversationPanel } from "./components/ConversationPanel";
import { OfficeStage } from "./components/OfficeStage";
import { StatusBar } from "./components/StatusBar";
import { createOfficeScene } from "./scene/createOfficeScene";
import { createDemoWorld } from "./world/createDemoWorld";
import { WorkspaceConversationController } from "./workspaces/conversationController";

export default function App() {
  const [world] = useState(() => createDemoWorld());
  const [workspaceConversation] = useState(
    () =>
      new WorkspaceConversationController({
        gateway: window.squidOffice.workspaces
      })
  );
  const snapshot = useSyncExternalStore(world.subscribe, world.getSnapshot);
  const workspaceSnapshot = useSyncExternalStore(
    workspaceConversation.subscribe,
    workspaceConversation.getSnapshot
  );
  const [activeEmployeeId, setActiveEmployeeId] =
    useState<EmployeeId>("assistant");
  const [collapsed, setCollapsed] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    world.start();
    return () => world.stop();
  }, [world]);

  useEffect(() => {
    void workspaceConversation.restore();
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

  const workingCount = EMPLOYEE_IDS.filter(
    (id) => snapshot.employees[id].sessionState === "working"
  ).length;

  return (
    <main className="office-shell">
      <StatusBar
        instituteName={workspaceSnapshot.activeWorkspace?.displayName ?? "乌贼研究院"}
        now={now}
        workingCount={workingCount}
        mode="demo"
      />
      <div className="office-shell__body">
        <div className="office-shell__stage">
          <OfficeStage
            snapshot={snapshot}
            selectedEmployeeId={activeEmployeeId}
            onSelectEmployee={selectEmployee}
            createScene={createOfficeScene}
          />
        </div>
        <ConversationPanel
          key={workspaceSnapshot.activeWorkspace?.workspaceId ?? "root"}
          world={snapshot}
          activeEmployeeId={activeEmployeeId}
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
          onSelectEmployee={selectEmployee}
          workspaceConversation={{
            messages: workspaceSnapshot.messages,
            busy: workspaceSnapshot.busy || !workspaceSnapshot.restored,
            onSendMessage: sendWorkspaceMessage
          }}
        />
      </div>
    </main>
  );
}
