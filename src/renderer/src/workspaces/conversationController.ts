import type { ConversationMessage } from "../../../shared/conversation";
import type {
  Workspace,
  WorkspaceBridge,
  WorkspaceConfirmation,
  WorkspaceImportScope,
  WorkspaceOperationReceipt
} from "../../../shared/workspace";

export interface WorkspaceConversationSnapshot {
  readonly messages: readonly ConversationMessage[];
  readonly workspaces: readonly Workspace[];
  readonly activeWorkspace: Workspace | null;
  readonly pending: WorkspaceConfirmation | null;
  readonly busy: boolean;
  readonly restored: boolean;
}

export interface WorkspaceConversationControllerOptions {
  readonly gateway: WorkspaceBridge;
  readonly now?: () => number;
}

const ROOT_CONTEXT = "root";

export class WorkspaceConversationController {
  private readonly gateway: WorkspaceBridge;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private readonly messagesByWorkspace = new Map<string, ConversationMessage[]>();
  private sequence = 0;
  private snapshot: WorkspaceConversationSnapshot;
  private restorePromise: Promise<void> | null = null;
  private lastInventoryKind: "included" | "excluded" = "included";
  private lastInventoryPage = 0;

  constructor(options: WorkspaceConversationControllerOptions) {
    this.gateway = options.gateway;
    this.now = options.now ?? Date.now;
    const messages = this.messagesFor(ROOT_CONTEXT);
    this.snapshot = {
      messages,
      workspaces: [],
      activeWorkspace: null,
      pending: null,
      busy: false,
      restored: false
    };
  }

  getSnapshot = (): WorkspaceConversationSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(patch: Partial<WorkspaceConversationSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  private messagesFor(workspaceId: string): ConversationMessage[] {
    const existing = this.messagesByWorkspace.get(workspaceId);
    if (existing) return existing;
    const initial: ConversationMessage = {
      id: "workspace-welcome",
      threadId: `workspace-${workspaceId}`,
      sender: "assistant",
      body:
        workspaceId === ROOT_CONTEXT
          ? "院长您好。可以让我创建或导入一个实验室，也可以问我已有哪些实验室。确认前我不会写入项目内容。"
          : "实验室已恢复。这里的项目回执与其他工作区隔离，模拟员工状态仍只用于演示。",
      sentAt: this.now(),
      delivery: "sent"
    };
    const messages = [initial];
    this.messagesByWorkspace.set(workspaceId, messages);
    return messages;
  }

  private contextId(): string {
    return this.snapshot.activeWorkspace?.workspaceId ?? ROOT_CONTEXT;
  }

  private append(sender: "director" | "assistant", body: string, receipt = false): void {
    this.sequence += 1;
    const context = this.contextId();
    const previous = this.messagesFor(context);
    const message: ConversationMessage = {
      id: `workspace-message-${this.sequence}`,
      threadId: `workspace-${context}`,
      sender,
      body,
      sentAt: this.now(),
      delivery: "sent",
      origin: receipt ? "workspace-receipt" : undefined
    };
    const messages = [...previous, message];
    this.messagesByWorkspace.set(context, messages);
    this.publish({ messages });
  }

  private activate(workspace: Workspace | null, receipt?: WorkspaceOperationReceipt): void {
    const messages = this.messagesFor(workspace?.workspaceId ?? ROOT_CONTEXT);
    this.publish({
      activeWorkspace: workspace,
      workspaces: this.snapshot.workspaces.some(
        (item) => item.workspaceId === workspace?.workspaceId
      )
        ? this.snapshot.workspaces.map((item) =>
            item.workspaceId === workspace?.workspaceId
              ? (workspace ?? item)
              : { ...item, isOpen: false }
          )
        : workspace
          ? [workspace, ...this.snapshot.workspaces.map((item) => ({ ...item, isOpen: false }))]
          : this.snapshot.workspaces,
      messages,
      pending: null
    });
    if (receipt) this.append("assistant", receipt.message, true);
  }

  async restore(): Promise<void> {
    if (this.restorePromise) return this.restorePromise;
    this.restorePromise = this.restoreInternal();
    return this.restorePromise;
  }

  private async restoreInternal(): Promise<void> {
    const result = await this.gateway.restoreWorkspaces();
    const activeWorkspace = result.activeWorkspace;
    this.publish({
      workspaces: result.workspaces,
      activeWorkspace,
      messages: this.messagesFor(activeWorkspace?.workspaceId ?? ROOT_CONTEXT),
      restored: true
    });
    if (result.error) {
      this.append("assistant", result.error.message, true);
    }
  }

  private expirePendingIfNeeded(): boolean {
    const pending = this.snapshot.pending;
    if (!pending || this.now() < pending.expiresAt) return false;
    this.publish({ pending: null });
    this.append("assistant", "这项确认已过期，请重新检查后再确认。", true);
    return true;
  }

  private receiptText(receipt: WorkspaceOperationReceipt): string {
    if (receipt.confirmation) {
      const action = receipt.confirmation.operation === "create-workspace" ? "创建" : "导入";
      return `${receipt.confirmation.summary}\n\n${this.inventoryPreview(receipt.confirmation.inventory)}\n请明确回复“确认${action}”，也可以取消。`;
    }
    return receipt.message;
  }

  private async run(operation: () => Promise<void>): Promise<boolean> {
    if (this.snapshot.busy) return false;
    this.publish({ busy: true });
    try {
      await operation();
      return true;
    } catch {
      this.append("assistant", "操作暂时无法完成，未执行任何项目变更。", true);
      return false;
    } finally {
      this.publish({ busy: false });
    }
  }

  async sendMessage(text: string): Promise<boolean> {
    const body = text.trim();
    if (!body || this.snapshot.busy) return false;
    this.append("director", body);
    return this.run(async () => {
      if (this.expirePendingIfNeeded()) return;
      if (this.snapshot.pending) {
        await this.handlePending(body);
        return;
      }
      if (/^(取消|算了|先不创建|先不导入|取消创建|取消导入)$/.test(body)) {
        this.append("assistant", "当前没有待取消的操作。");
        return;
      }
      if (/^(确认创建|确认导入)$/.test(body)) {
        this.append("assistant", "当前没有待确认的操作，旧确认已失效，请重新检查范围。");
        return;
      }
      if (/有哪些实验室|实验室列表|查看实验室|查询实验室/.test(body)) {
        const workspaces = await this.gateway.listWorkspaces();
        this.publish({ workspaces });
        this.append(
          "assistant",
          workspaces.length
            ? `现有 ${workspaces.length} 间实验室：${this.workspaceOptions(workspaces)}。可以告诉我打开哪一间。`
            : "还没有实验室。可以让我创建或导入一个。"
        );
        return;
      }
      if (/导入/.test(body) && /项目|实验室|目录/.test(body)) {
        await this.prepareImport(body);
        return;
      }
      const createMatch = body.match(/(?:创建|新建)(?:一个)?\s*(.+?实验室)/);
      if (createMatch?.[1]) {
        const receipt = await this.gateway.prepareCreate({ displayName: createMatch[1] });
        this.handleOperationReceipt(receipt);
        return;
      }
      if (/打开|切换到|恢复/.test(body)) {
        await this.openWorkspace(body);
        return;
      }
      this.append(
        "assistant",
        "我可以协助新建、导入、查看或切换实验室。创建和导入都会先说明范围，等你明确确认后才执行。"
      );
    });
  }

  private handleOperationReceipt(receipt: WorkspaceOperationReceipt): void {
    if (receipt.confirmation) {
      this.lastInventoryPage = 0;
      this.lastInventoryKind = "included";
      this.publish({ pending: receipt.confirmation });
      this.append("assistant", this.receiptText(receipt), true);
      return;
    }
    if (receipt.workspace && receipt.ok) {
      this.activate(receipt.workspace, receipt);
      return;
    }
    this.append("assistant", receipt.message, true);
  }

  private async handlePending(body: string): Promise<void> {
    const pending = this.snapshot.pending;
    if (!pending) return;
    if (/纳入清单|排除清单|继续查看清单/.test(body)) {
      this.showInventoryPage(body);
      return;
    }
    const confirmed =
      pending.operation === "create-workspace"
        ? body === "确认创建"
        : body === "确认导入";
    if (confirmed) {
      const receipt = await this.gateway.confirmOperation({
        confirmationId: pending.confirmationId
      });
      this.publish({ pending: null });
      this.handleOperationReceipt(receipt);
      return;
    }
    if (/^(取消|算了|先不创建|先不导入|取消创建|取消导入)$/.test(body)) {
      const receipt = await this.gateway.cancelOperation({
        confirmationId: pending.confirmationId
      });
      this.publish({ pending: null });
      this.append("assistant", receipt.message, true);
      return;
    }
    const rename = body.match(/(?:名称改成|改名为|项目名改为)(.+)/);
    if (rename?.[1] && pending.operation === "create-workspace") {
      const receipt = await this.gateway.updateCreateName({
        confirmationId: pending.confirmationId,
        displayName: rename[1]
      });
      this.handleOperationReceipt(receipt);
      return;
    }
    if (
      pending.operation === "import-workspace" &&
      /已提交|本地|工作树/.test(body) &&
      this.importScopeOf(body) !== pending.scope
    ) {
      this.publish({ pending: null });
      const receipt = await this.gateway.prepareImport({
        scope: this.importScopeOf(body)
      });
      this.handleOperationReceipt(receipt);
      return;
    }
    if (/创建|新建|导入/.test(body)) {
      this.append(
        "assistant",
        "已有一项操作等待确认。请先确认或取消当前操作，再提出新的创建或导入请求。"
      );
      return;
    }
    this.append(
      "assistant",
      `这项操作仍在等待明确确认。请回复“${pending.operation === "create-workspace" ? "确认创建" : "确认导入"}”，或先取消；含糊答复不会触发执行。`
    );
  }

  private importScopeOf(body: string): WorkspaceImportScope {
    const negated = /不包含|不包括|不要|排除|无需|不带/.test(body);
    const includesLocal = /本地|工作树/.test(body) && /包含|包括|带上/.test(body);
    return includesLocal && !negated ? "working-tree" : "committed";
  }

  private inventoryPreview(inventory: WorkspaceConfirmation["inventory"]): string {
    if (!inventory) return "";
    const included = inventory.files.slice(0, 8).map((file) => file.path).join("、") || "（无）";
    const excluded = inventory.skipped.slice(0, 8).map((file) => file.path).join("、") || "（无）";
    return `纳入示例：${included}；排除示例：${excluded}。可回复“查看纳入清单”或“查看排除清单”分段核对。`;
  }

  private showInventoryPage(body: string): void {
    const pending = this.snapshot.pending;
    if (!pending?.inventory) {
      this.append("assistant", "这项操作没有可展示的导入清单。");
      return;
    }
    if (/排除/.test(body)) this.lastInventoryKind = "excluded";
    if (/纳入/.test(body)) this.lastInventoryKind = "included";
    const continuing = /继续/.test(body);
    const page = continuing ? this.lastInventoryPage + 1 : 0;
    const inventory = pending.inventory;
    const entries =
      this.lastInventoryKind === "included" ? inventory.files : inventory.skipped;
    const pageSize = 20;
    const totalPages = Math.max(1, Math.ceil(entries.length / pageSize));
    if (page >= totalPages) {
      this.append("assistant", "已经到清单最后一页。");
      return;
    }
    this.lastInventoryPage = page;
    const items = entries.slice(page * pageSize, (page + 1) * pageSize);
    const title = this.lastInventoryKind === "included" ? "纳入" : "排除";
    const detail = items
      .map((item) => {
        const changes = "changes" in item && item.changes.length > 0
          ? ` [${item.changes.join("、")}]`
          : "reason" in item
            ? ` [${item.reason}]`
            : "";
        return `${item.path}${changes}`;
      })
      .join("；") || "（无）";
    this.append(
      "assistant",
      `来源「${inventory.sourceName}」，${title}清单，第 ${page + 1}/${totalPages} 页：${detail}${page + 1 < totalPages ? "\n回复“继续查看清单”看下一页。" : ""}`
    );
  }

  private async prepareImport(body: string): Promise<void> {
    const receipt = await this.gateway.prepareImport({
      scope: this.importScopeOf(body)
    });
    this.handleOperationReceipt(receipt);
  }

  private workspaceOptions(workspaces: readonly Workspace[]): string {
    const counts = new Map<string, number>();
    for (const workspace of workspaces) {
      counts.set(workspace.displayName, (counts.get(workspace.displayName) ?? 0) + 1);
    }
    return workspaces
      .map((workspace) => {
        const suffix = (counts.get(workspace.displayName) ?? 0) > 1
          ? `（workspaceId: ${workspace.workspaceId}）`
          : "";
        return `「${workspace.displayName}」${suffix}`;
      })
      .join("、");
  }

  private async openWorkspace(body: string): Promise<void> {
    if (!/^(?:请|帮我)?\s*(?:打开|切换到|恢复)/.test(body)) {
      this.append("assistant", "这句话没有明确的切换指令，当前实验室保持不变。");
      return;
    }
    const target = body.replace(/^(?:请|帮我)?\s*(?:打开|切换到|恢复)\s*/, "").trim();
    const id = target.match(/ws-[0-9a-f-]{36}/)?.[0];
    const matches = this.snapshot.workspaces.filter(
      (workspace) => workspace.workspaceId === id || workspace.displayName === target
    );
    if (matches.length !== 1) {
      this.append(
        "assistant",
        matches.length > 1
          ? `有同名实验室，请使用 workspaceId 指定要打开的工作区：${this.workspaceOptions(matches)}`
          : "没有找到这间实验室。可以先问我“有哪些实验室”。"
      );
      return;
    }
    const workspace = matches[0];
    if (!workspace) return;
    const receipt = await this.gateway.openWorkspace({ workspaceId: workspace.workspaceId });
    this.handleOperationReceipt(receipt);
  }
}
