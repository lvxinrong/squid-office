import type { Container } from "pixi.js";
import type {
  EmployeeId,
  ViewportSize,
  WorldSnapshot
} from "../../shared/world";

export interface OfficeSceneOptions {
  readonly stage: Container;
  readonly canvas?: HTMLCanvasElement;
  readonly onSelectEmployee: (employeeId: EmployeeId) => void;
}

export interface OfficeScene {
  update(snapshot: WorldSnapshot): void;
  setSelectedEmployee(employeeId: EmployeeId | null): void;
  resize(viewport: ViewportSize): void;
  tick(deltaMs: number): void;
  destroy(): void;
}

export type OfficeSceneFactory = (
  options: OfficeSceneOptions
) => OfficeScene | Promise<OfficeScene>;

export interface OfficeStageProps {
  readonly snapshot: WorldSnapshot | null;
  readonly selectedEmployeeId: EmployeeId | null;
  readonly onSelectEmployee: (employeeId: EmployeeId) => void;
  readonly createScene: OfficeSceneFactory;
}

export interface WorkspaceConversationProps {
  readonly messages: readonly import("../../shared/conversation").ConversationMessage[];
  readonly busy: boolean;
  readonly onSendMessage: (body: string) => Promise<boolean>;
}

export interface ConversationPanelProps {
  readonly world: WorldSnapshot;
  readonly workspaceConversation?: WorkspaceConversationProps;
  readonly activeEmployeeId: EmployeeId;
  readonly collapsed: boolean;
  readonly onCollapsedChange: (collapsed: boolean) => void;
  readonly onSelectEmployee: (employeeId: EmployeeId) => void;
}

export interface StatusBarProps {
  readonly instituteName: string;
  readonly now: Date;
  readonly workingCount: number;
  readonly mode: "demo";
}
