// 顶部状态栏：院名、在岗人数、数据来源和时钟。
// 只呈现事实，没有任何操作入口。

import { EMPLOYEE_IDS } from "../../../shared/world";
import type { StatusBarProps } from "../contracts";
import { brandIconUrl } from "../scene/portraits";

const MODE_LABEL: Readonly<Record<StatusBarProps["mode"], string>> = {
  demo: "演示数据"
};

function formatClock(now: Date): string {
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  return hours + ":" + minutes;
}

export function StatusBar({
  instituteName,
  now,
  workingCount,
  mode
}: StatusBarProps) {
  const mark = brandIconUrl();
  return (
    <header className="status-bar">
      <div className="status-bar__brand">
        {mark ? (
          <img className="status-bar__mark" src={mark} alt="" width={20} height={20} />
        ) : null}
        <span className="status-bar__name">{instituteName}</span>
      </div>
      <div className="status-bar__facts">
        <span className="status-bar__fact">
          工作中 {workingCount} / {EMPLOYEE_IDS.length}
        </span>
        <span className="status-bar__mode">{MODE_LABEL[mode]}</span>
      </div>
      <time className="status-bar__clock" dateTime={now.toISOString()}>
        {formatClock(now)}
      </time>
    </header>
  );
}
