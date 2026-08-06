import "./style.css";
import { WorkflowRuntime } from "./graph";
import { createLlmClient } from "./llm";
import { PERSONAS } from "./personas";
import {
  OPENROUTER_BASE_URL,
  OPENROUTER_DEFAULT_MODEL,
  clearTasks,
  loadSettings,
  loadTasks,
  saveSettings,
  saveTasks,
} from "./store";
import {
  ExpressionSchema,
  ProxySettingsSchema,
  expressionText,
  formatNumber,
  makeEvent,
  makeId,
  type AgentId,
  type Expression,
  type HumanReply,
  type ProxySettings,
  type TaskRecord,
  type TaskStatus,
  type TimelineEvent,
} from "./types";

const app = document.querySelector<HTMLDivElement>("#app")!;
let tasks = loadTasks();
let settings = loadSettings();
let runtime = createRuntime();
let selectedTaskId = tasks[0]?.id ?? null;
const runningIds = new Set<string>();

renderApp();

function createRuntime(): WorkflowRuntime {
  return new WorkflowRuntime(createLlmClient(settings));
}

function renderApp(): void {
  const selected = tasks.find((task) => task.id === selectedTaskId) ?? tasks[0] ?? null;
  if (selected && selectedTaskId !== selected.id) selectedTaskId = selected.id;
  app.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div>
          <div class="brand">
            <div class="brand-mark">队</div>
            <div>
              <h1>小队 · 数字员工平台</h1>
              <p class="subtitle">人物优先的纯浏览器 LangGraph.js 原型</p>
            </div>
          </div>
          <span class="mode-pill ${settings.mode === "proxy" ? "proxy" : ""}">${settings.mode === "proxy" ? "兼容 API" : "本地演示代理"}</span>
        </div>
        <div class="header-actions">
          <button class="btn soft" data-action="seed-demo">载入三项演示</button>
          <button class="btn" data-action="seed-boundary">添加越权任务</button>
          <button class="btn danger" data-action="clear-all" ${tasks.length ? "" : "disabled"}>清空记录</button>
        </div>
      </header>

      ${renderSettings()}
      ${renderComposer()}

      <section class="persona-grid">
        ${Object.values(PERSONAS).map(renderPersona).join("")}
      </section>

      <section class="workspace">
        ${renderTaskPanel(selected)}
        ${renderDetailPanel(selected)}
        ${renderTimelinePanel(selected)}
      </section>
    </div>
    <div class="toast-stack" id="toast-stack"></div>
  `;
  bindEvents();
}

function renderSettings(): string {
  return `
    <details class="panel settings">
      <summary>模型连接设置 · ${settings.mode === "proxy" ? escapeHtml(settings.model || "未填写模型") : "本地确定性演示"}</summary>
      <form id="settings-form" class="settings-grid">
        <div class="field">
          <label for="proxy-mode">运行模式</label>
          <select class="input" id="proxy-mode" name="mode">
            <option value="demo" ${settings.mode === "demo" ? "selected" : ""}>本地演示</option>
            <option value="proxy" ${settings.mode === "proxy" ? "selected" : ""}>OpenAI-compatible API</option>
          </select>
        </div>
        <div class="field">
          <label for="proxy-url">API 地址</label>
          <input class="input" id="proxy-url" name="baseUrl" placeholder="${OPENROUTER_BASE_URL}" value="${escapeAttr(settings.baseUrl)}" />
        </div>
        <div class="field">
          <label for="proxy-model">模型名</label>
          <input class="input" id="proxy-model" name="model" placeholder="${OPENROUTER_DEFAULT_MODEL}" value="${escapeAttr(settings.model)}" />
        </div>
        <div class="field">
          <label for="proxy-token">API Key（可选）</label>
          <input class="input" id="proxy-token" name="apiKey" type="password" autocomplete="off" placeholder="内网免鉴权模型可留空" value="${escapeAttr(settings.apiKey)}" />
        </div>
        <button class="btn primary" type="submit">保存并重载人物</button>
      </form>
      <div class="settings-note">默认预填 OpenRouter 与 <code>openrouter/free</code>。地址、模型和密钥都保存在本浏览器配置中；替换为自有 OpenAI-compatible 服务时不需要修改工作流。</div>
    </details>
  `;
}

function renderComposer(): string {
  return `
    <form id="task-form" class="panel composer">
      <div class="panel-header" style="padding:0 0 12px">
        <div><div class="eyebrow">Create task</div><h2>添加挂历任务</h2></div>
      </div>
      <div class="composer-grid">
        <div class="field"><label>左值</label><input class="input" name="left" type="number" step="any" value="7" required /></div>
        <div class="field"><label>运算</label><select class="input" name="operator"><option>+</option><option>-</option><option>×</option><option>÷</option></select></div>
        <div class="field"><label>右值</label><input class="input" name="right" type="number" step="any" value="5" required /></div>
        <div class="field"><label>计划日期</label><input class="input" name="plannedFor" type="date" value="${todayIso()}" required /></div>
        <div class="field"><label>派工方式</label><select class="input" name="requestedAgent"><option value="">阿监自动派工</option><option value="add-sub">人工指定小加</option><option value="mul-div">人工指定小乘</option></select></div>
        <button class="btn primary" type="submit">加入挂历</button>
      </div>
    </form>
  `;
}

function renderPersona(persona: (typeof PERSONAS)[AgentId]): string {
  const active = tasks.find((task) => isActive(task.status) && task.participants.includes(persona.id));
  return `
    <article class="panel persona-card" style="--accent:${persona.accent}">
      <div class="persona-top">
        <div class="persona-id"><div class="avatar">${persona.emoji}</div><div><div class="persona-name">${persona.name}</div><div class="persona-role">${persona.role}</div></div></div>
        <span class="availability ${active ? "busy" : ""}">${active ? "工作中" : "空闲"}</span>
      </div>
      <p class="persona-desc">${persona.responsibility}</p>
      <div class="tool-list">${persona.allowedTools.map((tool) => `<span class="tool-chip">${tool}</span>`).join("")}</div>
      <div class="forbidden">边界：${persona.forbidden}</div>
    </article>
  `;
}

function renderTaskPanel(selected: TaskRecord | null): string {
  const groups = groupTasksByDay(tasks);
  return `
    <section class="panel task-panel">
      <div class="panel-header"><div><div class="eyebrow">Test calendar</div><h2>测试挂历 · ${tasks.length}</h2></div></div>
      <div class="panel-scroll">
        ${tasks.length === 0 ? `<div class="empty-state"><div class="empty-icon">○</div><div>挂历还是空的<br/>载入演示或创建一项任务</div></div>` : groups.map(([date, items]) => `
          <div class="day-group">
            <div class="day-label">${dayName(date)}</div>
            ${items.map((task) => renderTaskCard(task, selected?.id === task.id)).join("")}
          </div>
        `).join("")}
      </div>
    </section>
  `;
}

function renderTaskCard(task: TaskRecord, selected: boolean): string {
  const assignee = task.assignedAgent ? PERSONAS[task.assignedAgent] : null;
  return `
    <button class="task-card ${selected ? "selected" : ""}" data-action="select-task" data-task-id="${task.id}">
      <div class="task-top"><div><div class="task-expression">${escapeHtml(expressionText(task.expression))}</div><div class="task-title">${escapeHtml(task.title)}</div></div>${statusPill(task.status)}</div>
      <div class="task-meta"><span class="agent-mini">${assignee ? `${assignee.emoji} ${assignee.name}` : "等待派工"}</span><span>${shortId(task.sessionId)}</span></div>
    </button>
  `;
}

function renderDetailPanel(task: TaskRecord | null): string {
  if (!task) return `<section class="panel detail-panel"><div class="empty-state"><div class="empty-icon">◇</div><div>选择任务后查看人物协作与状态图</div></div></section>`;
  const running = runningIds.has(task.id);
  return `
    <section class="panel detail-panel">
      <div class="panel-header"><div><div class="eyebrow">Task room</div><h2>任务工作间</h2></div>${statusPill(task.status)}</div>
      <div class="detail-body">
        <div class="task-hero">
          <div><div class="hero-label">当前表达式</div><div class="hero-expression">${escapeHtml(expressionText(task.expression))}</div></div>
          <div class="hero-actions">
            ${canStart(task.status) ? `<button class="btn primary" data-action="run-task" data-task-id="${task.id}" ${running ? "disabled" : ""}>${running ? `<span class="loading"></span> 运行中` : task.status === "retry_required" ? "创建新 session 重试" : "人工点击运行"}</button>` : ""}
            ${task.status === "pending" && task.requestedAgent ? `<span class="eyebrow">人工指定 ${PERSONAS[task.requestedAgent].name}</span>` : ""}
          </div>
        </div>
        <div class="facts">
          <div class="fact"><div class="fact-label">Session</div><div class="fact-value" title="${task.sessionId}">${shortId(task.sessionId)}</div></div>
          <div class="fact"><div class="fact-label">参与人物</div><div class="fact-value">${task.participants.map((id) => PERSONAS[id].name).join(" · ") || "尚未创建"}</div></div>
          <div class="fact"><div class="fact-label">预算</div><div class="fact-value">${task.llmCallCount}/4 模型 · ${task.transitionCount}/8 状态</div></div>
        </div>
        ${renderGraph(task)}
        ${renderOutcome(task)}
        ${renderHumanCard(task)}
      </div>
    </section>
  `;
}

function renderGraph(task: TaskRecord): string {
  const nodes = [
    ["supervisor_intake", "阿监受理", "识别与派工"],
    ["capability_guard", "能力守卫", "硬边界"],
    [task.assignedAgent === "mul-div" ? "mul_worker" : "add_worker", task.assignedAgent ? PERSONAS[task.assignedAgent].name : "对应专员", "工具执行"],
    ["human_review", "人工处理", "异常才进入"],
    ["supervisor_close", "阿监收口", "完成记录"],
  ] as const;
  const activeIndex = graphIndex(task);
  return `
    <div class="graph-wrap">
      <div class="graph-title"><span>LangGraph.js · ${escapeHtml(task.currentNode)}</span><span>thread ${shortId(task.sessionId)}</span></div>
      <div class="graph-flow">
        ${nodes.map(([id, name, sub], index) => `${index ? `<span class="graph-arrow">→</span>` : ""}<div class="graph-node ${isGraphActive(task, id) ? "active" : ""} ${index < activeIndex || isTerminal(task.status) ? "done" : ""}">${name}<span class="branch-label">${sub}</span></div>`).join("")}
      </div>
    </div>
  `;
}

function renderOutcome(task: TaskRecord): string {
  if (task.result !== null && task.status === "completed") {
    return `<div class="result-box"><div class="eyebrow">Result</div><div class="result-number">${formatNumber(task.result)}</div><div class="result-copy">由 ${task.assignedAgent ? PERSONAS[task.assignedAgent].name : "专员"} 在授权工具内完成，阿监已收口。</div></div>`;
  }
  if (task.outcome === "invalid") {
    return `<div class="result-box"><div class="eyebrow">Human decision</div><div class="result-number">无效输入</div><div class="result-copy">人确认无需继续计算，任务正常结束。</div></div>`;
  }
  if (task.error && task.status !== "needs_human") {
    return `<div class="result-box error"><div class="eyebrow">Stopped</div><div class="result-copy">${escapeHtml(task.error)}</div></div>`;
  }
  return "";
}

function renderHumanCard(task: TaskRecord): string {
  if (task.status !== "needs_human" || !task.humanRequest) return "";
  return `
    <div class="human-card">
      <div class="eyebrow">Human in the loop</div>
      <h3>${escapeHtml(task.humanRequest.question)}</h3>
      <p>${escapeHtml(task.humanRequest.detail)}</p>
      <div class="human-actions">
        <button class="btn soft tiny" data-action="human-invalid" data-task-id="${task.id}">标记无效输入</button>
        <button class="btn danger tiny" data-action="human-cancel" data-task-id="${task.id}">取消任务</button>
      </div>
      <form class="edit-row" data-form="human-edit" data-task-id="${task.id}">
        <input class="input" name="left" type="number" step="any" value="${task.expression.left}" required />
        <select class="input" name="operator"><option ${task.expression.operator === "+" ? "selected" : ""}>+</option><option ${task.expression.operator === "-" ? "selected" : ""}>-</option><option ${task.expression.operator === "×" ? "selected" : ""}>×</option><option ${task.expression.operator === "÷" ? "selected" : ""}>÷</option></select>
        <input class="input" name="right" type="number" step="any" value="${task.expression.right || 2}" required />
        <button class="btn primary tiny" type="submit">修改后继续</button>
      </form>
    </div>
  `;
}

function renderTimelinePanel(task: TaskRecord | null): string {
  return `
    <section class="panel timeline-panel">
      <div class="panel-header"><div><div class="eyebrow">Shared table</div><h2>互动与流转记录</h2></div></div>
      <div class="panel-scroll">
        ${!task ? `<div class="empty-state">这里会记录人物之间的结构化交接，未来可映射到飞书消息卡片。</div>` : `<div class="timeline">${[...task.events].reverse().map(renderEvent).join("")}</div>`}
      </div>
    </section>
  `;
}

function renderEvent(event: TimelineEvent): string {
  const actorName = event.actor === "human" ? "人" : event.actor === "platform" ? "平台" : PERSONAS[event.actor].name;
  return `
    <article class="event event-${event.tone}">
      <span class="event-dot"></span>
      <div class="event-head"><span class="event-title">${escapeHtml(event.title)}</span><time class="event-time">${formatTime(event.at)}</time></div>
      <div class="event-detail">${escapeHtml(event.detail)}</div>
      <span class="actor-tag">${actorName}</span>
    </article>
  `;
}

function bindEvents(): void {
  document.querySelectorAll<HTMLElement>("[data-action]").forEach((element) => {
    element.addEventListener("click", handleAction);
  });
  document.querySelector<HTMLFormElement>("#task-form")?.addEventListener("submit", handleCreateTask);
  document.querySelector<HTMLFormElement>("#settings-form")?.addEventListener("submit", handleSettings);
  document.querySelectorAll<HTMLFormElement>("[data-form='human-edit']").forEach((form) => form.addEventListener("submit", handleHumanEdit));
}

function handleAction(event: Event): void {
  const button = event.currentTarget as HTMLElement;
  const action = button.dataset.action;
  const taskId = button.dataset.taskId;
  if (action === "select-task" && taskId) {
    selectedTaskId = taskId;
    renderApp();
  } else if (action === "run-task" && taskId) {
    void runTask(taskId);
  } else if (action === "seed-demo") {
    seedDemo();
  } else if (action === "seed-boundary") {
    addBoundaryDemo();
  } else if (action === "human-invalid" && taskId) {
    void resumeTask(taskId, { action: "mark_invalid" });
  } else if (action === "human-cancel" && taskId) {
    void resumeTask(taskId, { action: "cancel" });
  } else if (action === "clear-all") {
    if (confirm("清空所有本地任务与互动记录？此操作不可撤销。")) {
      tasks = [];
      selectedTaskId = null;
      clearTasks();
      runtime = createRuntime();
      renderApp();
    }
  }
}

function handleCreateTask(event: SubmitEvent): void {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  const data = new FormData(form);
  const expression = parseExpression(data);
  if (!expression) return showToast("请输入有效表达式。", true);
  const requested = String(data.get("requestedAgent") ?? "") as AgentId | "";
  const task = createTask(expression, String(data.get("plannedFor")), requested || null);
  tasks = [task, ...tasks];
  selectedTaskId = task.id;
  persistAndRender();
  showToast("任务已加入挂历。 ");
}

function handleSettings(event: SubmitEvent): void {
  event.preventDefault();
  const data = new FormData(event.currentTarget as HTMLFormElement);
  const parsed = ProxySettingsSchema.safeParse({
    mode: data.get("mode"),
    baseUrl: String(data.get("baseUrl") ?? "").trim(),
    model: String(data.get("model") ?? "").trim(),
    apiKey: String(data.get("apiKey") ?? "").trim(),
  });
  if (!parsed.success) return showToast("代理设置格式无效。", true);
  if (parsed.data.mode === "proxy" && (!parsed.data.baseUrl || !parsed.data.model)) {
    return showToast("API 模式必须填写地址和模型名。", true);
  }
  markActiveTasksRetryRequired();
  settings = parsed.data;
  saveSettings(settings);
  runtime = createRuntime();
  persistAndRender();
  showToast("人物已使用新模型设置重新加载。 ");
}

function handleHumanEdit(event: SubmitEvent): void {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  const expression = parseExpression(new FormData(form));
  const taskId = form.dataset.taskId;
  if (!expression || !taskId) return showToast("修改后的表达式无效。", true);
  void resumeTask(taskId, { action: "edit", expression });
}

async function runTask(taskId: string): Promise<void> {
  const original = tasks.find((task) => task.id === taskId);
  if (!original || runningIds.has(taskId)) return;
  if (settings.mode === "proxy" && (!settings.baseUrl || !settings.model)) {
    return showToast("请先完成模型 API 设置。", true);
  }
  let task = original;
  if (task.status === "retry_required") {
    const oldSession = task.sessionId;
    task = {
      ...task,
      sessionId: makeId("thread"),
      previousSessionIds: [...task.previousSessionIds, oldSession],
      status: "pending",
      currentNode: "pending",
      assignedAgent: null,
      participants: [],
      result: null,
      outcome: null,
      error: null,
      humanRequest: null,
      transitionCount: 0,
      llmCallCount: 0,
      events: [...task.events, makeEvent("platform", "创建重试 session", `旧 session ${shortId(oldSession)} 保留在历史中。`, "info")],
    };
  }
  runningIds.add(taskId);
  replaceTask({
    ...task,
    status: "running",
    currentNode: "supervisor_intake",
    participants: task.participants.includes("supervisor") ? task.participants : [...task.participants, "supervisor"],
    updatedAt: new Date().toISOString(),
  });
  persistAndRender();
  try {
    const result = await runtime.start(task);
    replaceTask(result);
    showToast(result.status === "needs_human" ? "任务已暂停，等待人工处理。" : "任务运行结束。 ");
  } catch (error) {
    replaceTask({
      ...task,
      status: "failed",
      currentNode: "failed",
      outcome: "failed",
      error: errorMessage(error),
      events: [...task.events, makeEvent("platform", "运行时错误", errorMessage(error), "danger")],
      updatedAt: new Date().toISOString(),
    });
    showToast(errorMessage(error), true);
  } finally {
    runningIds.delete(taskId);
    persistAndRender();
  }
}

async function resumeTask(taskId: string, reply: HumanReply): Promise<void> {
  const task = tasks.find((item) => item.id === taskId);
  if (!task || task.status !== "needs_human" || runningIds.has(taskId)) return;
  runningIds.add(taskId);
  renderApp();
  try {
    const result = await runtime.resume(task, reply);
    replaceTask(result);
    showToast("人工回复已写入原 session，流程继续。 ");
  } catch (error) {
    replaceTask({
      ...task,
      status: "retry_required",
      currentNode: "retry_required",
      humanRequest: null,
      error: `恢复失败：${errorMessage(error)}`,
      events: [...task.events, makeEvent("platform", "checkpoint 恢复失败", "请创建新 session 重试。", "danger")],
      updatedAt: new Date().toISOString(),
    });
    showToast(errorMessage(error), true);
  } finally {
    runningIds.delete(taskId);
    persistAndRender();
  }
}

function seedDemo(): void {
  const today = todayIso();
  const tomorrow = offsetDateIso(1);
  const seeded = [
    createTask({ left: 7, operator: "+", right: 5 }, today, null, "加法日常检查"),
    createTask({ left: 7, operator: "×", right: 5 }, tomorrow, null, "乘法能力检查"),
    createTask({ left: 8, operator: "÷", right: 0 }, tomorrow, null, "异常与人工协作"),
  ];
  tasks = [...seeded, ...tasks];
  selectedTaskId = seeded[0]!.id;
  persistAndRender();
  showToast("三项演示任务已加入挂历。 ");
}

function addBoundaryDemo(): void {
  const task = createTask({ left: 9, operator: "×", right: 3 }, todayIso(), "add-sub", "故意越权派工");
  tasks = [task, ...tasks];
  selectedTaskId = task.id;
  persistAndRender();
  showToast("已创建一项故意交给小加的乘法任务。 ");
}

function createTask(expression: Expression, plannedFor: string, requestedAgent: AgentId | null, title = "手动创建任务"): TaskRecord {
  const now = new Date().toISOString();
  const id = makeId("task");
  return {
    id,
    sessionId: makeId("thread"),
    previousSessionIds: [],
    title,
    expression,
    plannedFor,
    status: "pending",
    currentNode: "pending",
    assignedAgent: null,
    requestedAgent,
    participants: [],
    events: [makeEvent("human", "任务加入挂历", `${expressionText(expression)}，等待人工点击运行。`, "neutral")],
    result: null,
    outcome: null,
    error: null,
    humanRequest: null,
    transitionCount: 0,
    llmCallCount: 0,
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function parseExpression(data: FormData): Expression | null {
  const parsed = ExpressionSchema.safeParse({
    left: Number(data.get("left")),
    operator: data.get("operator"),
    right: Number(data.get("right")),
  });
  return parsed.success ? parsed.data : null;
}

function markActiveTasksRetryRequired(): void {
  tasks = tasks.map((task) => isActive(task.status) ? {
    ...task,
    status: "retry_required",
    currentNode: "retry_required",
    humanRequest: null,
    events: [...task.events, makeEvent("platform", "运行时已重载", "模型设置变化，需要创建新 session 重试。", "warning")],
  } : task);
}

function replaceTask(task: TaskRecord): void {
  tasks = tasks.map((item) => item.id === task.id ? task : item);
}

function persistAndRender(): void {
  saveTasks(tasks);
  renderApp();
}

function groupTasksByDay(records: TaskRecord[]): Array<[string, TaskRecord[]]> {
  const groups = new Map<string, TaskRecord[]>();
  [...records].sort((a, b) => a.plannedFor.localeCompare(b.plannedFor) || b.createdAt.localeCompare(a.createdAt)).forEach((task) => {
    const list = groups.get(task.plannedFor) ?? [];
    list.push(task);
    groups.set(task.plannedFor, list);
  });
  return [...groups.entries()];
}

function statusPill(status: TaskStatus): string {
  const label: Record<TaskStatus, string> = {
    pending: "待运行", running: "运行中", needs_human: "等待人工", completed: "已完成",
    failed: "已失败", cancelled: "已取消", retry_required: "需要重试",
  };
  return `<span class="status-pill status-${status}">${label[status]}</span>`;
}

function graphIndex(task: TaskRecord): number {
  if (task.currentNode === "supervisor_intake") return 0;
  if (task.currentNode === "capability_guard") return 1;
  if (task.currentNode === "add_worker" || task.currentNode === "mul_worker") return 2;
  if (task.currentNode === "human_review" || task.status === "needs_human") return 3;
  if (isTerminal(task.status)) return 4;
  return -1;
}

function isGraphActive(task: TaskRecord, node: string): boolean {
  if (task.status === "needs_human") return node === "human_review";
  if (isTerminal(task.status)) return node === "supervisor_close";
  return task.currentNode === node;
}

function canStart(status: TaskStatus): boolean { return status === "pending" || status === "retry_required"; }
function isActive(status: TaskStatus): boolean { return status === "running" || status === "needs_human"; }
function isTerminal(status: TaskStatus): boolean { return status === "completed" || status === "failed" || status === "cancelled"; }

function dayName(date: string): string {
  if (date === todayIso()) return `今天 · ${date}`;
  if (date === offsetDateIso(1)) return `明天 · ${date}`;
  return date;
}

function todayIso(): string { return localIsoDate(new Date()); }
function offsetDateIso(days: number): string { const date = new Date(); date.setDate(date.getDate() + days); return localIsoDate(date); }
function localIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatTime(value: string): string {
  return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(value));
}

function shortId(id: string): string { return id.split("_").at(-1)?.slice(0, 8) ?? id.slice(0, 8); }
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function escapeHtml(value: string): string { return value.replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]!); }
function escapeAttr(value: string): string { return escapeHtml(value); }

function showToast(message: string, error = false): void {
  const stack = document.querySelector<HTMLDivElement>("#toast-stack");
  if (!stack) return;
  const toast = document.createElement("div");
  toast.className = `toast ${error ? "error" : ""}`;
  toast.textContent = message;
  stack.append(toast);
  setTimeout(() => toast.remove(), 3200);
}
