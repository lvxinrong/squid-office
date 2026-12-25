import { Application } from "pixi.js";
import { useEffect, useRef, useState } from "react";
import type { OfficeStageProps } from "../contracts";
import {
  createOfficeStageRuntime,
  type OfficeStageRuntime
} from "./officeStageRuntime";

export function OfficeStage({
  snapshot,
  selectedEmployeeId,
  onSelectEmployee,
  createScene
}: OfficeStageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<OfficeStageRuntime | null>(null);
  const snapshotRef = useRef(snapshot);
  const selectedEmployeeRef = useRef(selectedEmployeeId);
  const onSelectEmployeeRef = useRef(onSelectEmployee);
  const [failed, setFailed] = useState(false);

  snapshotRef.current = snapshot;
  selectedEmployeeRef.current = selectedEmployeeId;
  onSelectEmployeeRef.current = onSelectEmployee;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    setFailed(false);
    const runtime = createOfficeStageRuntime({
      host,
      application: new Application(),
      createScene,
      getSnapshot: () => snapshotRef.current,
      getSelectedEmployeeId: () => selectedEmployeeRef.current,
      onSelectEmployee: (employeeId) => {
        onSelectEmployeeRef.current(employeeId);
      },
      onError: () => setFailed(true)
    });
    runtimeRef.current = runtime;
    void runtime.mount();

    return () => {
      runtime.dispose();
      if (runtimeRef.current === runtime) {
        runtimeRef.current = null;
      }
    };
  }, [createScene]);

  useEffect(() => {
    runtimeRef.current?.update(snapshot);
  }, [snapshot]);

  useEffect(() => {
    runtimeRef.current?.setSelectedEmployee(selectedEmployeeId);
  }, [selectedEmployeeId]);

  return (
    <>
      <div className="office-stage" ref={hostRef} role="region" />
      {failed ? (
        <div className="office-stage__error" role="alert">
          像素办公室暂时无法初始化，请重新打开窗口。
        </div>
      ) : null}
    </>
  );
}
