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
  type ParticipantId,
  type ProxySettings,
  type TaskRecord,
  type TaskStatus,
  type TestStep,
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
              <p class="subtitle">人物优先的算术模块测试团队 · LangGraph.js 原型</p>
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

      ${renderRoleChart()}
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

function renderRoleChart(): string {
  const manager = PERSONAS.supervisor;
  const addTester = PERSONAS["add-sub"];
  const mulTester = PERSONAS["mul-div"];
  const humanTester = PERSONAS["mul-div-human"];
  return `
    <section class="role-map" aria-label="人物职责与交接图">
      <div class="role-map-heading">
        <div><div class="eyebrow">Role orchestration</div><h2>人物职责与交接</h2></div>
        <span>测试用例按模块分流，只有异常进入碳基员工</span>
      </div>
      <div class="role-map-flow">
        <div class="role-box manager"><strong>${manager.name}</strong><span>${manager.role}</span><small>计划 · 派工 · 收口</small></div>
        <span class="role-arrow">→</span>
        <div class="role-routes">
          <div class="role-route">
            <span class="route-tag">＋／－ 用例</span>
            <span class="role-arrow">→</span>
            <div class="role-box silicon"><strong>${addTester.name}</strong><span>${addTester.role}</span><small>自动执行并记录输出</small></div>
          </div>
          <div class="role-route">
            <span class="route-tag">×／÷ 用例</span>
            <span class="role-arrow">→</span>
            <div class="role-box silicon"><strong>${mulTester.name}</strong><span>${mulTester.role}</span><small>自动执行 · 识别异常</small></div>
            <span class="exception-link">异常 →</span>
            <div class="role-box carbon"><strong>${humanTester.name}</strong><span>${humanTester.role}</span><small>修改 · 无效 · 取消</small></div>
          </div>
        </div>
      </div>
    </section>
  `;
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
        <div><div class="eyebrow">Create scenario</div><h2>添加多步骤测试场景</h2></div>
        <span class="composer-hint">步骤按顺序执行，可跨 S0 / S1 / C1</span>
      </div>
      <div class="scenario-meta">
        <div class="field"><label>场景名称</label><input class="input" name="title" value="跨模块回归场景" required /></div>
        <div class="field"><label>计划日期</label><input class="input" name="plannedFor" type="date" value="${todayIso()}" required /></div>
      </div>
      <div class="step-editor-head"><span>测试步骤</span><span id="step-count">2 steps</span></div>
      <div class="step-editor" id="step-editor">
        ${renderStepEditor(0, { left: 3, operator: "+", right: 5 }, null)}
        ${renderStepEditor(1, { left: 7, operator: "÷", right: 4 }, null)}
      </div>
      <div class="composer-actions">
        <button class="btn soft" type="button" data-composer-action="add-step">＋ 添加步骤</button>
        <button class="btn primary" type="submit">场景加入挂历</button>
      </div>
    </form>
  `;
}

function renderStepEditor(index: number, expression: Expression = { left: 1, operator: "+", right: 1 }, requestedAgent: AgentId | null = null): string {
  return `
    <div class="step-editor-row" data-step-row>
      <span class="step-number">${index + 1}</span>
      <div class="field"><label>左值</label><input class="input" name="stepLeft" type="number" step="any" value="${expression.left}" required /></div>
      <div class="field"><label>运算</label><select class="input" name="stepOperator">${["+", "-", "×", "÷"].map((operator) => `<option ${operator === expression.operator ? "selected" : ""}>${operator}</option>`).join("")}</select></div>
      <div class="field"><label>右值</label><input class="input" name="stepRight" type="number" step="any" value="${expression.right}" required /></div>
      <div class="field"><label>派工边界</label><select class="input" name="stepRequestedAgent"><option value="">阿监自动派工</option><option value="add-sub" ${requestedAgent === "add-sub" ? "selected" : ""}>强制小加 S0</option><option value="mul-div" ${requestedAgent === "mul-div" ? "selected" : ""}>强制小乘 S1</option></select></div>
      <button class="step-remove" type="button" data-composer-action="remove-step" aria-label="删除步骤 ${index + 1}">×</button>
    </div>
  `;
}

function renderPersona(persona: (typeof PERSONAS)[ParticipantId]): string {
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
      <div class="task-top"><div><div class="task-expression scenario-expression">${escapeHtml(scenarioText(task))}</div><div class="task-title">${escapeHtml(task.title)}</div></div>${statusPill(task.status)}</div>
      <div class="task-meta"><span class="agent-mini">${assignee ? `${assignee.emoji} ${assignee.name}` : "等待派工"}</span><span>步骤 ${Math.min(task.currentStepIndex + 1, task.steps.length)}/${task.steps.length}</span></div>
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
          <div><div class="hero-label">当前步骤 ${task.currentStepIndex + 1} / ${task.steps.length}</div><div class="hero-expression">${escapeHtml(expressionText(task.expression))}</div></div>
          <div class="hero-actions">
            ${canStart(task.status) ? `<button class="btn primary" data-action="run-task" data-task-id="${task.id}" ${running ? "disabled" : ""}>${running ? `<span class="loading"></span> 运行中` : task.status === "retry_required" ? "创建新 session 重试" : "人工点击运行"}</button>` : ""}
            ${task.status === "pending" && task.requestedAgent ? `<span class="eyebrow">人工指定 ${PERSONAS[task.requestedAgent].name}</span>` : ""}
          </div>
        </div>
        ${renderStepProgress(task)}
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

function renderStepProgress(task: TaskRecord): string {
  return `
    <div class="scenario-steps" aria-label="测试场景步骤">
      ${task.steps.map((step, index) => `
        <div class="scenario-step status-${step.status} ${index === task.currentStepIndex ? "current" : ""}">
          <span class="scenario-step-index">${index + 1}</span>
          <div><strong>${escapeHtml(expressionText(step.expression))}</strong><small>${step.assignedAgent ? PERSONAS[step.assignedAgent].name : step.requestedAgent ? `指定 ${PERSONAS[step.requestedAgent].name}` : "自动派工"}</small></div>
          <span class="scenario-step-result">${step.result !== null ? formatNumber(step.result) : step.outcome === "invalid" ? "无效" : step.status === "failed" ? "失败" : step.status === "needs_human" ? "C1" : step.status === "completed" ? "完成" : "待执行"}</span>
        </div>
      `).join("")}
    </div>
  `;
}

function renderGraph(task: TaskRecord): string {
  const nodes = [
    ["supervisor_intake", "阿监受理", "识别与派工"],
    ["capability_guard", "能力守卫", "硬边界"],
    [task.assignedAgent === "mul-div" ? "mul_worker" : "add_worker", task.assignedAgent ? PERSONAS[task.assignedAgent].name : "对应数字员工", "模块测试"],
    ["human_review", "小乘 C1", "异常才进入"],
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
    const outputs = task.steps.map((step) => `${expressionText(step.expression)} = ${step.result === null ? step.outcome === "invalid" ? "无效" : "—" : formatNumber(step.result)}`).join("；");
    return `<div class="result-box"><div class="eyebrow">Scenario completed · ${task.steps.length} steps</div><div class="result-number">${formatNumber(task.result)}</div><div class="result-copy">${escapeHtml(outputs)}。阿监已完成整个场景收口。</div></div>`;
  }
  if (task.outcome === "invalid") {
    return `<div class="result-box"><div class="eyebrow">C1 decision</div><div class="result-number">无效测试输入</div><div class="result-copy">小乘 C1 确认该用例不再进入模块执行，测试正常收口。</div></div>`;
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
      <div class="eyebrow">小乘 C1 · Carbon in the loop</div>
      <h3>${escapeHtml(task.humanRequest.question)}</h3>
      <p>${escapeHtml(task.humanRequest.detail)}</p>
      <div class="human-actions">
        <button class="btn soft tiny" data-action="human-invalid" data-task-id="${task.id}">标记无效测试输入</button>
        <button class="btn danger tiny" data-action="human-cancel" data-task-id="${task.id}">取消测试用例</button>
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
  const actorName = event.actor === "human" ? "挂历操作者" : event.actor === "platform" ? "平台" : PERSONAS[event.actor].name;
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
  const taskForm = document.querySelector<HTMLFormElement>("#task-form");
  taskForm?.addEventListener("submit", handleCreateTask);
  taskForm?.addEventListener("click", handleComposerAction);
  document.querySelector<HTMLFormElement>("#settings-form")?.addEventListener("submit", handleSettings);
  document.querySelectorAll<HTMLFormElement>("[data-form='human-edit']").forEach((form) => form.addEventListener("submit", handleHumanEdit));
}

function handleComposerAction(event: MouseEvent): void {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-composer-action]");
  if (!button) return;
  const editor = document.querySelector<HTMLDivElement>("#step-editor");
  if (!editor) return;
  if (button.dataset.composerAction === "add-step") {
    editor.insertAdjacentHTML("beforeend", renderStepEditor(editor.querySelectorAll("[data-step-row]").length));
  } else if (button.dataset.composerAction === "remove-step") {
    if (editor.querySelectorAll("[data-step-row]").length === 1) {
      return showToast("测试场景至少保留一个步骤。", true);
    }
    button.closest("[data-step-row]")?.remove();
  }
  renumberStepEditors(editor);
}

function renumberStepEditors(editor: HTMLElement): void {
  const rows = editor.querySelectorAll<HTMLElement>("[data-step-row]");
  rows.forEach((row, index) => {
    const number = row.querySelector<HTMLElement>(".step-number");
    const remove = row.querySelector<HTMLButtonElement>("[data-composer-action='remove-step']");
    if (number) number.textContent = String(index + 1);
    if (remove) remove.setAttribute("aria-label", `删除步骤 ${index + 1}`);
  });
  const count = document.querySelector<HTMLElement>("#step-count");
  if (count) count.textContent = `${rows.length} steps`;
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
  const steps = parseScenarioSteps(data);
  if (!steps) return showToast("请检查每一个测试步骤。", true);
  const title = String(data.get("title") ?? "").trim();
  const task = createTask(steps, String(data.get("plannedFor")), title || "手动创建测试场景");
  tasks = [task, ...tasks];
  selectedTaskId = task.id;
  persistAndRender();
  showToast(`包含 ${steps.length} 个步骤的测试场景已加入挂历。`);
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
    const activeStep = task.steps[task.currentStepIndex]!;
    const resetStep: TestStep = {
      ...activeStep,
      status: "pending",
      assignedAgent: null,
      result: null,
      outcome: null,
      error: null,
      transitionCount: 0,
      llmCallCount: 0,
      retryCount: 0,
    };
    task = {
      ...task,
      sessionId: makeId("thread"),
      previousSessionIds: [...task.previousSessionIds, oldSession],
      steps: task.steps.map((step, index) => index === task.currentStepIndex ? resetStep : step),
      expression: resetStep.expression,
      requestedAgent: resetStep.requestedAgent,
      status: "pending",
      currentNode: "pending",
      assignedAgent: null,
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
  task = syncActiveStep({
    ...task,
    status: "running",
    currentNode: "supervisor_intake",
    participants: task.participants.includes("supervisor") ? task.participants : [...task.participants, "supervisor"],
    updatedAt: new Date().toISOString(),
  });
  replaceTask(task);
  persistAndRender();
  try {
    const firstResult = syncActiveStep(await runtime.start(task));
    const result = await continueScenario(firstResult);
    replaceTask(result);
    showToast(result.status === "needs_human" ? `步骤 ${result.currentStepIndex + 1} 已暂停，等待小乘 C1。` : "测试场景运行结束。 ");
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
    const resumed = syncActiveStep(await runtime.resume(task, reply));
    const result = await continueScenario(resumed);
    replaceTask(result);
    showToast("小乘 C1 的处理已写入原 session，场景继续。 ");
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

async function continueScenario(initial: TaskRecord): Promise<TaskRecord> {
  let task = initial;
  while (task.status === "completed" && task.currentStepIndex < task.steps.length - 1) {
    task = advanceToNextStep(task);
    replaceTask(task);
    persistAndRender();
    task = syncActiveStep(await runtime.start(task));
  }
  return task;
}

function syncActiveStep(task: TaskRecord): TaskRecord {
  const index = task.currentStepIndex;
  const active = task.steps[index];
  if (!active) return task;
  const step: TestStep = {
    ...active,
    expression: task.expression,
    requestedAgent: task.requestedAgent,
    status: task.status,
    assignedAgent: task.assignedAgent,
    result: task.result,
    outcome: task.outcome,
    error: task.error,
    transitionCount: task.transitionCount,
    llmCallCount: task.llmCallCount,
    retryCount: task.retryCount,
  };
  return { ...task, steps: task.steps.map((item, stepIndex) => stepIndex === index ? step : item) };
}

function advanceToNextStep(task: TaskRecord): TaskRecord {
  const nextIndex = task.currentStepIndex + 1;
  const next = task.steps[nextIndex]!;
  return {
    ...task,
    currentStepIndex: nextIndex,
    expression: next.expression,
    requestedAgent: next.requestedAgent,
    status: "running",
    currentNode: "supervisor_intake",
    assignedAgent: null,
    result: null,
    outcome: null,
    error: null,
    humanRequest: null,
    transitionCount: next.transitionCount,
    llmCallCount: next.llmCallCount,
    retryCount: next.retryCount,
    events: [
      ...task.events,
      makeEvent("supervisor", "阿监推进下一步骤", `开始步骤 ${nextIndex + 1}/${task.steps.length}：${expressionText(next.expression)}。`, "info"),
    ],
    updatedAt: new Date().toISOString(),
  };
}

function seedDemo(): void {
  const today = todayIso();
  const tomorrow = offsetDateIso(1);
  const seeded = [
    createTask([{ expression: { left: 7, operator: "+", right: 5 }, requestedAgent: null }], today, "加法模块冒烟测试"),
    createTask([{ expression: { left: 7, operator: "×", right: 5 }, requestedAgent: null }], tomorrow, "乘法模块冒烟测试"),
    createTask([{ expression: { left: 8, operator: "÷", right: 0 }, requestedAgent: null }], tomorrow, "除法异常与 C1 协作"),
  ];
  tasks = [...seeded, ...tasks];
  selectedTaskId = seeded[0]!.id;
  persistAndRender();
  showToast("三项模块测试用例已加入挂历。 ");
}

function addBoundaryDemo(): void {
  const task = createTask([{ expression: { left: 9, operator: "×", right: 3 }, requestedAgent: "add-sub" }], todayIso(), "故意越权的模块测试派工");
  tasks = [task, ...tasks];
  selectedTaskId = task.id;
  persistAndRender();
  showToast("已创建一项故意交给小加 S0 的乘法模块测试用例。 ");
}

function createTask(
  inputs: Array<{ expression: Expression; requestedAgent: AgentId | null }>,
  plannedFor: string,
  title = "手动创建模块测试场景",
): TaskRecord {
  const now = new Date().toISOString();
  const id = makeId("task");
  const steps = inputs.map((input): TestStep => ({
    id: makeId("step"),
    expression: input.expression,
    requestedAgent: input.requestedAgent,
    status: "pending",
    assignedAgent: null,
    result: null,
    outcome: null,
    error: null,
    transitionCount: 0,
    llmCallCount: 0,
    retryCount: 0,
  }));
  const first = steps[0]!;
  return {
    id,
    sessionId: makeId("thread"),
    previousSessionIds: [],
    title,
    steps,
    currentStepIndex: 0,
    expression: first.expression,
    plannedFor,
    status: "pending",
    currentNode: "pending",
    assignedAgent: null,
    requestedAgent: first.requestedAgent,
    participants: [],
    events: [makeEvent("human", "测试场景加入挂历", `${steps.length} 个步骤：${steps.map((step) => expressionText(step.expression)).join(" → ")}。`, "neutral")],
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

function parseScenarioSteps(data: FormData): Array<{ expression: Expression; requestedAgent: AgentId | null }> | null {
  const lefts = data.getAll("stepLeft");
  const operators = data.getAll("stepOperator");
  const rights = data.getAll("stepRight");
  const requestedAgents = data.getAll("stepRequestedAgent");
  if (lefts.length === 0 || lefts.length !== operators.length || lefts.length !== rights.length) return null;
  const steps: Array<{ expression: Expression; requestedAgent: AgentId | null }> = [];
  for (let index = 0; index < lefts.length; index += 1) {
    const parsed = ExpressionSchema.safeParse({
      left: Number(lefts[index]),
      operator: operators[index],
      right: Number(rights[index]),
    });
    if (!parsed.success) return null;
    const requested = String(requestedAgents[index] ?? "");
    if (requested && requested !== "add-sub" && requested !== "mul-div") return null;
    steps.push({ expression: parsed.data, requestedAgent: requested ? requested as AgentId : null });
  }
  return steps;
}

function markActiveTasksRetryRequired(): void {
  tasks = tasks.map((task) => {
    if (!isActive(task.status)) return task;
    return {
      ...task,
      status: "retry_required" as const,
      currentNode: "retry_required",
      humanRequest: null,
      steps: task.steps.map((step, index) => index === task.currentStepIndex ? { ...step, status: "retry_required" as const } : step),
      events: [...task.events, makeEvent("platform", "运行时已重载", "模型设置变化，需要从当前步骤创建新 session 重试。", "warning")],
    };
  });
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
function scenarioText(task: TaskRecord): string { return task.steps.map((step) => expressionText(step.expression)).join(" → "); }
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
