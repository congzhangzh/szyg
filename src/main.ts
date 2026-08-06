import "./style.css";
import { WorkflowRuntime, type StepListener } from "./graph";
import * as icons from "./icons";
import { createLlmClient } from "./llm";
import { PERSONAS, label } from "./personas";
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
const overlays = document.querySelector<HTMLDivElement>("#overlays")!;

/**
 * 一个开关同时控制两件事：View Transitions 和图节点之间的节奏延迟。
 * Playwright 用 `reducedMotion: "reduce"` 关掉它们——测试不需要演示节奏，
 * 也不希望 ::view-transition 覆盖层干扰可操作性判定。
 */
const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const PACE_MS = REDUCED ? 0 : 360;

let tasks = loadTasks();
let settings = loadSettings();
let runtime = createRuntime();
let selectedTaskId = tasks[0]?.id ?? null;
const runningIds = new Set<string>();
let transitioning = false;

function createRuntime(): WorkflowRuntime {
  return new WorkflowRuntime(createLlmClient(settings), PACE_MS);
}

// ─────────────────────────────────────────────────────────── SOP 规范定义

type Substrate = "silicon" | "carbon" | "platform";

interface SopStep {
  no: string;
  title: string;
  substrate: Substrate;
  actors: readonly ParticipantId[];
  can: string;
  cannot: string;
}

/**
 * Banner 里的 SOP 是「规范」：静态、带角色与边界标注。
 * 每个任务行里的图才是这套规范的「实例」，会逐节点点亮。
 * substrate 讲的是这一道工序由什么承担，与 Persona.kind（角色类型）不是一回事：
 * 阿监是管理角色，但它由模型驱动，所以受理与收口两道工序都是硅基。
 */
const SOP_STEPS: readonly SopStep[] = [
  {
    no: "①", title: "受理识别", substrate: "silicon", actors: ["supervisor"],
    can: "识别归属 · 派工", cannot: "不执行被测模块",
  },
  {
    no: "②", title: "能力守卫", substrate: "platform", actors: [],
    can: "校验人物与工具权限", cannot: "模型输出不能绕过",
  },
  {
    no: "③", title: "模块执行", substrate: "silicon", actors: ["add-sub", "mul-div"],
    can: "按模块分流执行", cannot: "越模块一律拒绝",
  },
  {
    no: "④", title: "收口记录", substrate: "silicon", actors: ["supervisor"],
    can: "汇总结论 · 归档", cannot: "不修改测试结果",
  },
  {
    no: "⑤", title: "人工判定", substrate: "carbon", actors: ["mul-div-human"],
    can: "修改 · 标记无效 · 取消", cannot: "不绕过权限边界",
  },
];

/** 每行那张实例图的节点，对应真实的 LangGraph 节点 id。 */
const GRAPH_NODES = [
  { key: "supervisor_intake", short: "受理" },
  { key: "capability_guard", short: "守卫" },
  { key: "worker", short: "执行" },
  { key: "human_review", short: "判定" },
  { key: "supervisor_close", short: "收口" },
] as const;

type NodeState = "pending" | "active" | "done" | "blocked";

// ─────────────────────────────────────────────────────────── 渲染入口

function renderApp(): void {
  if (REDUCED || !document.startViewTransition || transitioning) return paint();
  transitioning = true;
  const vt = document.startViewTransition(() => paint());
  vt.ready.catch(() => {});
  vt.finished.catch(() => {}).finally(() => { transitioning = false; });
}

function paint(): void {
  const selected = tasks.find((task) => task.id === selectedTaskId) ?? tasks[0] ?? null;
  if (selected && selectedTaskId !== selected.id) selectedTaskId = selected.id;
  const scroll = captureScroll();
  app.innerHTML = `
    <div class="app-shell">
      ${renderTopbar()}
      ${renderSop()}
      ${renderWorkbench(selected)}
    </div>
  `;
  restoreScroll(scroll);
}

/** 并发跑多个任务时渲染很频繁，不保住滚动位置的话表格会疯狂跳回顶部。 */
function captureScroll(): number[] {
  return [...app.querySelectorAll<HTMLElement>(".panel-scroll")].map((el) => el.scrollTop);
}

function restoreScroll(values: number[]): void {
  app.querySelectorAll<HTMLElement>(".panel-scroll").forEach((el, index) => {
    const value = values[index];
    if (value) el.scrollTop = value;
  });
}

// ─────────────────────────────────────────────────────────── 顶栏

function renderTopbar(): string {
  const proxy = settings.mode === "proxy";
  return `
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark">${icons.iconGrid()}</span>
        <span class="brand-text">
          <h1>小队 · 数字员工平台</h1>
          <p class="subtitle">硅基 + 碳基协同迭代 SOP · LangGraph.js 原型</p>
        </span>
      </div>
      <div class="header-actions">
        <span class="mode-pill ${proxy ? "proxy" : ""}">${proxy ? "兼容 API" : "本地演示代理"}</span>
        <button class="btn" data-action="open-settings">模型设置</button>
        <button class="btn soft" data-action="seed-demo">载入三项演示</button>
        <button class="btn" data-action="seed-boundary">添加越权任务</button>
        <button class="btn danger" data-action="clear-all" ${tasks.length ? "" : "disabled"}>清空记录</button>
      </div>
    </header>
  `;
}

// ─────────────────────────────────────────────────────────── Banner：SOP 规范

function renderSop(): string {
  const busy = new Set<ParticipantId>();
  for (const task of tasks) {
    if (isActive(task.status)) task.participants.forEach((id) => busy.add(id));
  }

  const main = SOP_STEPS.slice(0, 4)
    .map((step, index) => `${index ? `<span class="sop-link" aria-hidden="true"></span>` : ""}${renderSopStep(step, busy)}`)
    .join("");

  return `
    <section class="sop" aria-label="模块测试 SOP">
      <div class="sop-head">
        <div>
          <div class="eyebrow">Standard operating procedure</div>
          <h2>模块测试 SOP</h2>
        </div>
        <p class="sop-lede">测试用例按模块分流，只有边界外的例外才进入碳基员工</p>
      </div>

      <div class="sop-body">
        <div class="sop-flow">
          ${main}
          <div class="sop-branch">
            <span class="sop-escalation">仅异常升级</span>
            ${renderSopStep(SOP_STEPS[4]!, busy)}
            <span class="sop-return">判定后回到 ④ 收口</span>
          </div>
        </div>
        ${renderSopModel()}
      </div>

      <p class="sop-thesis">
        <b>硅基承担稳定重复的部分 · 碳基只处理边界外的例外</b>
        <span>例外沉淀回 SOP，下一版硅基承担更多 —— 产出稳态，成本递减</span>
      </p>

      ${renderSopCounts()}
    </section>
  `;
}

function renderSopStep(step: SopStep, busy: Set<ParticipantId>): string {
  const active = step.actors.some((id) => busy.has(id));
  const badge = step.substrate === "platform" ? "平台" : step.substrate === "carbon" ? "碳基" : "硅基";
  const actors = step.actors.length
    ? step.actors.map((id) => renderSopActor(id, busy.has(id))).join("")
    : `<div class="sop-actor is-code">
         <span class="sop-avatar">${icons.iconPlatform()}</span>
         <span class="sop-actor-text"><b>平台代码</b><small>不由任何角色执行</small></span>
       </div>`;

  return `
    <article class="sop-step is-${step.substrate} ${active ? "is-busy" : ""}">
      <header class="sop-step-head">
        <span class="sop-step-no">${step.no}</span>
        <h3>${step.title}</h3>
        <span class="sop-substrate">${badge}</span>
      </header>
      <div class="sop-actors">${actors}</div>
      <ul class="sop-rules">
        <li class="sop-can"><span aria-hidden="true">✓</span>${escapeHtml(step.can)}</li>
        <li class="sop-cannot"><span aria-hidden="true">✗</span>${escapeHtml(step.cannot)}</li>
      </ul>
    </article>
  `;
}

function renderSopActor(id: ParticipantId, busy: boolean): string {
  const persona = PERSONAS[id];
  return `
    <div class="sop-actor" style="--accent:${persona.accent}">
      <span class="sop-avatar">${persona.icon}</span>
      <span class="sop-actor-text">
        <b>${escapeHtml(persona.fn)}</b>
        <small>${escapeHtml(persona.name)}<span class="sop-grade">${escapeHtml(persona.grade)}</span></small>
      </span>
      <span class="sop-dot ${busy ? "is-busy" : ""}" title="${busy ? "工作中" : "空闲"}"></span>
    </div>
  `;
}

/**
 * 运营模型：产出持平、碳基占比递减。
 * 这是「模型」不是「实测」，所以图上必须写清楚——被追问数据来源时这是护身符。
 */
function renderSopModel(): string {
  const output = [[0, 26], [50, 25], [100, 26]];
  const carbon = [[0, 20], [50, 42], [100, 62]];
  const line = (points: number[][]) => points.map(([x, y]) => `${x},${y}`).join(" ");
  const dots = (points: number[][], cls: string) =>
    points.map(([x, y]) => `<circle class="${cls}" cx="${x}" cy="${y}" r="3.4" />`).join("");

  return `
    <aside class="sop-model" aria-label="运营模型示意">
      <div class="sop-model-head">
        <b>运营模型</b>
        <span class="sop-model-note">非实测数据 · 示意</span>
      </div>
      <svg class="sop-model-chart" viewBox="0 0 100 76" role="img"
           aria-label="示意：随 SOP 迭代，产出保持稳态，碳基介入占比下降">
        <line class="grid" x1="0" y1="26" x2="100" y2="26" />
        <polyline class="line-output" points="${line(output)}" />
        <polyline class="line-carbon" points="${line(carbon)}" />
        ${dots(output, "dot-output")}
        ${dots(carbon, "dot-carbon")}
        <text class="tick" x="0" y="74">v1</text>
        <text class="tick" x="50" y="74" text-anchor="middle">v2</text>
        <text class="tick" x="100" y="74" text-anchor="end">v3</text>
      </svg>
      <ul class="sop-model-legend">
        <li><i class="swatch-output"></i>产出 · 稳态</li>
        <li><i class="swatch-carbon"></i>碳基介入占比 · 递减</li>
      </ul>
    </aside>
  `;
}

function renderSopCounts(): string {
  let blocked = 0;
  let carbon = 0;
  let events = 0;
  for (const task of tasks) {
    for (const event of task.events) {
      events += 1;
      if (event.title === "能力守卫拒绝越权" || event.title === "工具权限拒绝") blocked += 1;
      if (event.actor === "mul-div-human") carbon += 1;
    }
  }
  const tile = (value: string, name: string, hint: string, tone = "") =>
    `<div class="count ${tone}"><b>${value}</b><span>${name}</span><small>${hint}</small></div>`;

  return `
    <div class="sop-counts">
      <span class="sop-counts-label">本场真实计数</span>
      ${tile(String(blocked), "硬边界拦截", "平台强制，非模型自觉", blocked ? "is-danger" : "")}
      ${tile(String(carbon), "碳基介入", "只在边界外发生", carbon ? "is-carbon" : "")}
      ${tile(String(events), "结构化交接", "每一步都可复核")}
      ${tile("4 · 8 · 1", "每步上限", "模型调用 · 状态转换 · 人工修改")}
    </div>
  `;
}

// ─────────────────────────────────────────────────────────── 工作台（多维表格）

function renderWorkbench(selected: TaskRecord | null): string {
  const runnable = tasks.filter((task) => canStart(task.status)).length;
  const groups = groupTasksByDay(tasks);
  return `
    <section class="panel bench" aria-label="任务工作台">
      <div class="bench-bar">
        <span class="bench-view">${icons.iconGrid()}表格视图${icons.iconChevron()}</span>
        <span class="bench-tools">字段 · 筛选 · 排序</span>
        <span class="bench-name">任务工作台 · <b>多维表格</b><span class="bench-count">${tasks.length} 条记录</span></span>
        <span class="bench-actions">
          <button class="btn soft" data-action="open-composer">＋ 新建场景</button>
          <button class="btn primary" data-action="run-all" ${runnable ? "" : "disabled"}>
            ${icons.iconPlay()} 全部运行${runnable ? ` · ${runnable}` : ""}
          </button>
        </span>
      </div>

      <div class="bench-scroll panel-scroll">
        <div class="bench-head" role="row">
          <span class="cell cell-case">${icons.fieldText()}用例</span>
          <span class="cell cell-chain">${icons.fieldPerson()}派工链</span>
          <span class="cell cell-graph">${icons.fieldFlow()}LangGraph 实时</span>
          <span class="cell cell-result">${icons.fieldSelect()}结果</span>
          <span class="cell cell-op"></span>
        </div>
        ${tasks.length === 0 ? renderBenchEmpty() : groups.map(([date, items]) => `
          <div class="bench-group">
            <div class="bench-group-head">${icons.fieldDate()}${escapeHtml(dayName(date))}<span>${items.length}</span></div>
            ${items.map((task) => renderRecord(task, selected?.id === task.id)).join("")}
          </div>
        `).join("")}
      </div>

      <p class="bench-foot">原型内模拟；上线后为飞书多维表格同一套字段，人机交互走飞书消息卡片。</p>
    </section>
  `;
}

function renderBenchEmpty(): string {
  return `
    <div class="empty-state">
      <div class="empty-icon">${icons.iconGrid()}</div>
      <p>表里还没有记录</p>
      <p class="empty-hint">点「载入三项演示」，或「＋ 新建场景」自己排一条。</p>
    </div>
  `;
}

function renderRecord(task: TaskRecord, open: boolean): string {
  return `
    <div class="bench-record ${open ? "is-open" : ""}">
      <div class="task-card bench-row" role="button" tabindex="0"
           aria-expanded="${open}" data-action="select-task" data-task-id="${task.id}">
        <span class="cell cell-case">
          <b class="task-expression">${escapeHtml(scenarioText(task))}</b>
          <small class="task-title">${escapeHtml(task.title)}</small>
        </span>
        <span class="cell cell-chain">${renderChain(task)}</span>
        <span class="cell cell-graph">${renderRowGraph(task)}</span>
        <span class="cell cell-result">
          ${statusPill(task.status)}
          ${task.result !== null && task.status === "completed" ? `<b class="cell-value">${formatNumber(task.result)}</b>` : ""}
        </span>
        <span class="cell cell-op">
          ${runButton(task, false)}
          <span class="row-caret" aria-hidden="true">${icons.iconChevron()}</span>
        </span>
      </div>
      ${open ? renderRecordDetail(task) : ""}
    </div>
  `;
}

/** 派工链 = 这个任务里员工之间的交接，一眼看到活在谁手里流转过。 */
function renderChain(task: TaskRecord): string {
  if (!task.participants.length) {
    return `<span class="chain-empty">等待派工</span>`;
  }
  return `<span class="chain">${task.participants.map((id) => {
    const persona = PERSONAS[id];
    return `<span class="chain-node is-${persona.kind}" style="--accent:${persona.accent}"
                  title="${escapeAttr(label(id))}">${persona.icon}<i>${escapeHtml(persona.grade)}</i></span>`;
  }).join(`<span class="chain-arrow" aria-hidden="true"></span>`)}</span>`;
}

/** 这一行自己的 LangGraph 实例图。显示真实节点 id 和 thread，不是装饰性示意。 */
function renderRowGraph(task: TaskRecord): string {
  const states = rowNodeStates(task);
  const workerId = task.assignedAgent === "mul-div" ? "mul_worker" : "add_worker";
  const nodes = GRAPH_NODES.map((node, index) => {
    const state = states[index]!;
    const realId = node.key === "worker" ? workerId : node.key;
    return `${index ? `<span class="lg-edge ${states[index - 1] === "done" ? "is-done" : ""}"></span>` : ""}
      <span class="lg-node is-${state}" style="view-transition-name:lg-${task.id}-${node.key}"
            title="${escapeAttr(realId)}">
        <i></i><em>${node.short}</em>
      </span>`;
  }).join("");

  return `
    <span class="lg">
      <span class="lg-track">${nodes}</span>
      <span class="lg-meta">
        <code class="lg-node-id">${escapeHtml(currentNodeId(task, workerId))}</code>
        <code class="lg-thread">thread ${escapeHtml(shortId(task.sessionId))}</code>
      </span>
    </span>
  `;
}

function currentNodeId(task: TaskRecord, workerId: string): string {
  if (task.status === "pending") return "— 未启动";
  if (task.status === "retry_required") return "— 需新 session";
  if (isBlocked(task)) return "capability_guard ✗";
  if (task.status === "needs_human") return "human_review";
  if (isTerminal(task.status)) return "supervisor_close";
  return task.currentNode === "add_worker" || task.currentNode === "mul_worker" ? workerId : task.currentNode;
}

function rowNodeStates(task: TaskRecord): NodeState[] {
  // 越权被拦：守卫处终止，后面的节点保持空心——流程在哪儿断的要看得见
  if (isBlocked(task)) return ["done", "blocked", "pending", "pending", "pending"];
  if (task.status === "pending" || task.status === "retry_required") {
    return ["pending", "pending", "pending", "pending", "pending"];
  }
  if (task.status === "needs_human") return ["done", "done", "done", "active", "pending"];
  if (isTerminal(task.status)) {
    const usedHuman = task.participants.includes("mul-div-human");
    return ["done", "done", "done", usedHuman ? "done" : "pending", "done"];
  }
  const index = graphIndex(task);
  return GRAPH_NODES.map((_, i) => (i < index ? "done" : i === index ? "active" : "pending"));
}

function isBlocked(task: TaskRecord): boolean {
  return task.events.some((event) => event.title === "能力守卫拒绝越权" || event.title === "工具权限拒绝");
}

function runButton(task: TaskRecord, primary: boolean): string {
  if (!canStart(task.status)) return "";
  const busy = runningIds.has(task.id);
  const text = busy ? "运行中" : task.status === "retry_required" ? "创建新 session 重试" : "人工点击运行";
  const inner = busy ? `<span class="loading"></span>` : icons.iconPlay();
  if (!primary) {
    return `<button class="btn icon-btn" data-action="run-task" data-task-id="${task.id}"
              ${busy ? "disabled" : ""} aria-label="运行此记录" title="运行">${inner}</button>`;
  }
  return `<button class="btn primary" data-action="run-task" data-task-id="${task.id}" ${busy ? "disabled" : ""}>
            ${inner} ${text}
          </button>`;
}

// ─────────────────────────────────────────────────────────── 展开的记录

function renderRecordDetail(task: TaskRecord): string {
  return `
    <div class="bench-detail detail-panel">
      <div class="rec-hero">
        <div>
          <div class="hero-label">当前步骤 ${Math.min(task.currentStepIndex + 1, task.steps.length)} / ${task.steps.length} ${statusPill(task.status)}</div>
          <div class="hero-expression">${escapeHtml(expressionText(task.expression))}</div>
        </div>
        <div class="rec-actions">
          ${task.status === "pending" && task.requestedAgent ? `<span class="rec-forced">人工指定 ${escapeHtml(label(task.requestedAgent))}</span>` : ""}
          ${runButton(task, true)}
        </div>
      </div>

      ${renderStepProgress(task)}

      <div class="facts">
        <div class="fact"><div class="fact-label">Session</div><div class="fact-value" title="${escapeAttr(task.sessionId)}">${escapeHtml(shortId(task.sessionId))}</div></div>
        <div class="fact"><div class="fact-label">参与人物</div><div class="fact-value">${task.participants.map((id) => escapeHtml(PERSONAS[id].name)).join(" · ") || "尚未创建"}</div></div>
        <div class="fact"><div class="fact-label">预算</div><div class="fact-value">${task.llmCallCount}/4 模型 · ${task.transitionCount}/8 状态</div></div>
      </div>

      ${renderInterception(task)}
      ${renderOutcome(task)}
      ${renderHumanCard(task)}
      ${renderRecordLog(task)}
    </div>
  `;
}

function renderStepProgress(task: TaskRecord): string {
  return `
    <div class="scenario-steps" aria-label="测试场景步骤">
      ${task.steps.map((step, index) => `
        <div class="scenario-step status-${step.status} ${index === task.currentStepIndex ? "current" : ""}">
          <span class="scenario-step-index">${index + 1}</span>
          <div>
            <strong>${escapeHtml(expressionText(step.expression))}</strong>
            <small>${step.assignedAgent ? escapeHtml(PERSONAS[step.assignedAgent].fn) : step.requestedAgent ? `指定 ${escapeHtml(PERSONAS[step.requestedAgent].name)}` : "自动派工"}</small>
          </div>
          <span class="scenario-step-result">${step.result !== null ? formatNumber(step.result)
            : step.outcome === "invalid" ? "无效"
            : step.status === "failed" ? "失败"
            : step.status === "needs_human" ? "C1"
            : step.status === "completed" ? "完成"
            : step.status === "running" ? "进行中" : "待执行"}</span>
        </div>
      `).join("")}
    </div>
  `;
}

/** 越权被拦是全场最有力的一击，值得一块整宽的、说清「谁强制的」的区域。 */
function renderInterception(task: TaskRecord): string {
  if (!isBlocked(task)) return "";
  const event = task.events.find((e) => e.title === "能力守卫拒绝越权" || e.title === "工具权限拒绝");
  return `
    <div class="interception">
      <div class="interception-mark">${icons.iconBlocked()}</div>
      <div>
        <div class="interception-title">${escapeHtml(event?.title ?? "能力守卫拒绝越权")}</div>
        <p class="interception-rule">${escapeHtml(event?.detail ?? task.error ?? "")}</p>
        <p class="interception-note">由平台代码强制执行，不依赖模型自觉</p>
      </div>
    </div>
  `;
}

function renderOutcome(task: TaskRecord): string {
  if (task.result !== null && task.status === "completed") {
    const outputs = task.steps
      .map((step) => `${expressionText(step.expression)} = ${step.result === null ? (step.outcome === "invalid" ? "无效" : "—") : formatNumber(step.result)}`)
      .join("；");
    return `<div class="result-box">
      <div class="eyebrow">场景收口 · ${task.steps.length} 个步骤</div>
      <div class="result-number">${formatNumber(task.result)}</div>
      <div class="result-copy">${escapeHtml(outputs)}。${escapeHtml(label("supervisor"))} 已完成整个场景收口。</div>
    </div>`;
  }
  if (task.outcome === "invalid") {
    return `<div class="result-box">
      <div class="eyebrow">C1 判定</div>
      <div class="result-number">无效测试输入</div>
      <div class="result-copy">${escapeHtml(label("mul-div-human"))} 确认该用例不再进入模块执行，测试正常收口。</div>
    </div>`;
  }
  if (task.error && task.status !== "needs_human" && !isBlocked(task)) {
    return `<div class="result-box error">
      <div class="eyebrow">已停止</div>
      <div class="result-copy">${escapeHtml(task.error)}</div>
    </div>`;
  }
  return "";
}

/** 人机交互按上线后的真实形态呈现：一张推送到飞书的消息卡片。 */
function renderHumanCard(task: TaskRecord): string {
  if (task.status !== "needs_human" || !task.humanRequest) return "";
  const persona = PERSONAS["mul-div-human"];
  const worker = task.assignedAgent ? label(task.assignedAgent) : label("mul-div");
  return `
    <div class="lark">
      <div class="lark-sender">
        <span class="lark-bot">${icons.iconBot()}</span>
        <b>测试机器人</b>
        <time>${escapeHtml(formatTime(new Date().toISOString()))}</time>
      </div>
      <div class="human-card lark-card">
        <div class="lark-card-head">
          ${icons.iconWarning()}<span>测试异常待判定</span>
        </div>
        <div class="lark-card-body">
          <div class="eyebrow lark-eyebrow">${escapeHtml(label("mul-div-human"))} · Carbon in the loop</div>
          <div class="lark-expression">${escapeHtml(expressionText(task.expression))}</div>
          <dl class="lark-fields">
            <div><dt>模块</dt><dd>${escapeHtml(persona.operators.join(" / "))}</dd></div>
            <div><dt>执行人</dt><dd>${escapeHtml(worker)}</dd></div>
            <div><dt>异常</dt><dd>${escapeHtml(task.humanRequest.detail)}</dd></div>
            <div><dt>待办</dt><dd>${escapeHtml(task.humanRequest.question)}</dd></div>
          </dl>
          <form class="lark-edit edit-row" data-form="human-edit" data-task-id="${task.id}">
            <label class="lark-edit-label">修改用例</label>
            <div class="lark-edit-row">
              <input class="input" name="left" type="number" step="any" value="${task.expression.left}" required aria-label="左值" />
              <select class="input" name="operator" aria-label="运算">
                ${(["+", "-", "×", "÷"] as const).map((op) => `<option ${task.expression.operator === op ? "selected" : ""}>${op}</option>`).join("")}
              </select>
              <input class="input" name="right" type="number" step="any" value="${task.expression.right || 2}" required aria-label="右值" />
              <button class="btn primary" type="submit">修改后继续</button>
            </div>
          </form>
          <div class="human-actions lark-actions">
            <button class="btn soft" data-action="human-invalid" data-task-id="${task.id}">标记无效测试输入</button>
            <button class="btn danger" data-action="human-cancel" data-task-id="${task.id}">取消测试用例</button>
          </div>
        </div>
      </div>
      <p class="lark-note">上线后由飞书机器人推送给责任人，可直接在飞书内完成处置。</p>
    </div>
  `;
}

const TONE_LABEL: Record<TimelineEvent["tone"], string> = {
  neutral: "记录", info: "进行", success: "成功", warning: "警示", danger: "拦截",
};

function renderRecordLog(task: TaskRecord): string {
  return `
    <div class="timeline-panel log">
      <div class="log-head">
        <span class="cell log-time">${icons.fieldDate()}时间</span>
        <span class="cell log-actor">${icons.fieldPerson()}执行人</span>
        <span class="cell log-act">${icons.fieldText()}动作</span>
        <span class="cell log-tone">${icons.fieldSelect()}结果</span>
      </div>
      <div class="log-body">
        ${[...task.events].reverse().map(renderLogRow).join("")}
      </div>
    </div>
  `;
}

function renderLogRow(event: TimelineEvent): string {
  const actor = event.actor === "human"
    ? { name: "挂历操作者", icon: icons.iconCarbon(14), accent: "#6E7972", kind: "carbon" }
    : event.actor === "platform"
      ? { name: "平台", icon: icons.iconPlatform(14), accent: "#3C4A54", kind: "platform" }
      : { name: label(event.actor), icon: PERSONAS[event.actor].icon, accent: PERSONAS[event.actor].accent, kind: PERSONAS[event.actor].kind };

  return `
    <div class="log-row event-${event.tone}">
      <span class="cell log-time"><time>${escapeHtml(formatTime(event.at))}</time></span>
      <span class="cell log-actor">
        <span class="person-chip is-${actor.kind}" style="--accent:${actor.accent}">${actor.icon}</span>
        <span class="person-name">${escapeHtml(actor.name)}</span>
      </span>
      <span class="cell log-act">
        <b>${escapeHtml(event.title)}</b>
        <small>${escapeHtml(event.detail)}</small>
      </span>
      <span class="cell log-tone"><span class="tone-tag tone-${event.tone}">${TONE_LABEL[event.tone]}</span></span>
    </div>
  `;
}

// ─────────────────────────────────────────────────────────── 抽屉（常驻 #app 之外）

function renderOverlays(): void {
  overlays.innerHTML = `
    <dialog id="composer-dialog" class="sheet">
      <form id="task-form" method="dialog">
        <header class="sheet-head">
          <div><div class="eyebrow">新建记录</div><h2>添加多步骤测试场景</h2></div>
          <button class="btn icon-btn" type="button" data-action="close-sheet" aria-label="关闭">✕</button>
        </header>
        <div class="sheet-body">
          <p class="sheet-hint">步骤按顺序执行，可跨 S0 / S1 / C1。除零步骤才会进入碳基员工。</p>
          <div class="scenario-meta">
            <div class="field"><label for="f-title">场景名称</label><input class="input" id="f-title" name="title" value="跨模块回归场景" required /></div>
            <div class="field"><label for="f-date">计划日期</label><input class="input" id="f-date" name="plannedFor" type="date" value="${todayIso()}" required /></div>
          </div>
          <div class="step-editor-head"><span>测试步骤</span><span id="step-count">2 steps</span></div>
          <div class="step-editor" id="step-editor">
            ${renderStepEditor(0, { left: 3, operator: "+", right: 5 }, null)}
            ${renderStepEditor(1, { left: 7, operator: "÷", right: 4 }, null)}
          </div>
          <button class="btn soft" type="button" data-composer-action="add-step">＋ 添加步骤</button>
        </div>
        <footer class="sheet-foot">
          <button class="btn" type="button" data-action="close-sheet">取消</button>
          <button class="btn primary" type="submit">场景加入挂历</button>
        </footer>
      </form>
    </dialog>

    <dialog id="settings-dialog" class="sheet">
      <form id="settings-form" method="dialog">
        <header class="sheet-head">
          <div><div class="eyebrow">Runtime</div><h2>模型连接设置</h2></div>
          <button class="btn icon-btn" type="button" data-action="close-sheet" aria-label="关闭">✕</button>
        </header>
        <div class="sheet-body">
          <div class="settings-grid">
            <div class="field">
              <label for="proxy-mode">运行模式</label>
              <select class="input" id="proxy-mode" name="mode">
                <option value="demo" ${settings.mode === "demo" ? "selected" : ""}>本地演示</option>
                <option value="proxy" ${settings.mode === "proxy" ? "selected" : ""}>OpenAI-compatible API</option>
              </select>
            </div>
            <div class="field"><label for="proxy-url">API 地址</label><input class="input" id="proxy-url" name="baseUrl" placeholder="${OPENROUTER_BASE_URL}" value="${escapeAttr(settings.baseUrl)}" /></div>
            <div class="field"><label for="proxy-model">模型名</label><input class="input" id="proxy-model" name="model" placeholder="${OPENROUTER_DEFAULT_MODEL}" value="${escapeAttr(settings.model)}" /></div>
            <div class="field"><label for="proxy-token">API Key（可选）</label><input class="input" id="proxy-token" name="apiKey" type="password" autocomplete="off" placeholder="内网免鉴权模型可留空" value="${escapeAttr(settings.apiKey)}" /></div>
          </div>
          <p class="sheet-note">演示默认走<b>本地确定性代理</b>，不联网、不产生模型费用。换成自有 OpenAI-compatible 服务时只改地址和模型名，工作流与能力守卫都不用动。</p>
        </div>
        <footer class="sheet-foot">
          <button class="btn" type="button" data-action="close-sheet">取消</button>
          <button class="btn primary" type="submit">保存并重载人物</button>
        </footer>
      </form>
    </dialog>

    <dialog id="confirm-clear-dialog" class="sheet is-narrow">
      <header class="sheet-head"><div><h2>清空所有记录？</h2></div></header>
      <div class="sheet-body"><p class="sheet-note">将删除本浏览器内全部测试场景与流转记录，此操作不可撤销。</p></div>
      <footer class="sheet-foot">
        <button class="btn" type="button" data-action="close-sheet">取消</button>
        <button class="btn danger" type="button" data-action="confirm-clear">确认清空</button>
      </footer>
    </dialog>
  `;
}

function renderStepEditor(index: number, expression: Expression = { left: 1, operator: "+", right: 1 }, requestedAgent: AgentId | null = null): string {
  return `
    <div class="step-editor-row" data-step-row>
      <span class="step-number">${index + 1}</span>
      <div class="field"><label>左值</label><input class="input" name="stepLeft" type="number" step="any" value="${expression.left}" required /></div>
      <div class="field"><label>运算</label><select class="input" name="stepOperator">${(["+", "-", "×", "÷"] as const).map((op) => `<option ${op === expression.operator ? "selected" : ""}>${op}</option>`).join("")}</select></div>
      <div class="field"><label>右值</label><input class="input" name="stepRight" type="number" step="any" value="${expression.right}" required /></div>
      <div class="field"><label>派工边界</label><select class="input" name="stepRequestedAgent">
        <option value="">阿监自动派工</option>
        <option value="add-sub" ${requestedAgent === "add-sub" ? "selected" : ""}>强制小加 S0</option>
        <option value="mul-div" ${requestedAgent === "mul-div" ? "selected" : ""}>强制小乘 S1</option>
      </select></div>
      <button class="step-remove" type="button" data-composer-action="remove-step" aria-label="删除步骤 ${index + 1}">✕</button>
    </div>
  `;
}

function openSheet(name: "composer" | "settings" | "confirm-clear"): void {
  renderOverlays();
  document.querySelector<HTMLDialogElement>(`#${name}-dialog`)?.showModal();
}

function closeSheets(): void {
  overlays.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((sheet) => sheet.close());
}

// ─────────────────────────────────────────────────────────── 事件（boot 时绑定一次）

/**
 * 全局委托，只绑定一次。
 * 之前每次渲染都重新逐个绑定，一旦有元素常驻 #app 之外（抽屉、toast），
 * 就会每渲染一次叠加一个监听器——点一下按钮会触发 N 次。
 */
function bindGlobalEvents(): void {
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const composer = target.closest<HTMLElement>("[data-composer-action]");
    if (composer) return runComposerAction(composer);
    const action = target.closest<HTMLElement>("[data-action]");
    if (action) return runAction(action);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const row = (event.target as HTMLElement).closest<HTMLElement>(".bench-row[data-action]");
    if (!row) return;
    event.preventDefault();
    runAction(row);
  });

  document.addEventListener("submit", (event) => {
    const form = event.target as HTMLFormElement;
    if (form.id === "task-form") return handleCreateTask(event as SubmitEvent);
    if (form.id === "settings-form") return handleSettings(event as SubmitEvent);
    if (form.dataset.form === "human-edit") return handleHumanEdit(event as SubmitEvent);
  });
}

function runAction(element: HTMLElement): void {
  const action = element.dataset.action;
  const taskId = element.dataset.taskId;
  switch (action) {
    case "select-task":
      if (!taskId) return;
      selectedTaskId = selectedTaskId === taskId ? null : taskId;
      return renderApp();
    case "run-task":
      if (taskId) void runTask(taskId);
      return;
    case "run-all":
      return runAll();
    case "seed-demo":
      return seedDemo();
    case "seed-boundary":
      return addBoundaryDemo();
    case "human-invalid":
      if (taskId) void resumeTask(taskId, { action: "mark_invalid" });
      return;
    case "human-cancel":
      if (taskId) void resumeTask(taskId, { action: "cancel" });
      return;
    case "open-composer":
      return openSheet("composer");
    case "open-settings":
      return openSheet("settings");
    case "clear-all":
      return openSheet("confirm-clear");
    case "confirm-clear":
      closeSheets();
      tasks = [];
      selectedTaskId = null;
      clearTasks();
      runtime = createRuntime();
      renderApp();
      return showToast("已清空全部记录。");
    case "close-sheet":
      return closeSheets();
    default:
      return;
  }
}

function runComposerAction(button: HTMLElement): void {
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

function handleCreateTask(event: SubmitEvent): void {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const data = new FormData(form);
  const steps = parseScenarioSteps(data);
  if (!steps) return showToast("请检查每一个测试步骤。", true);
  const title = String(data.get("title") ?? "").trim();
  const task = createTask(steps, String(data.get("plannedFor")), title || "手动创建测试场景");
  tasks = [task, ...tasks];
  selectedTaskId = task.id;
  closeSheets();
  persistAndRender();
  showToast(`包含 ${steps.length} 个步骤的测试场景已加入挂历。`);
}

function handleSettings(event: SubmitEvent): void {
  event.preventDefault();
  const data = new FormData(event.target as HTMLFormElement);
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
  closeSheets();
  persistAndRender();
  showToast("人物已使用新模型设置重新加载。");
}

function handleHumanEdit(event: SubmitEvent): void {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const expression = parseExpression(new FormData(form));
  const taskId = form.dataset.taskId;
  if (!expression || !taskId) return showToast("修改后的表达式无效。", true);
  void resumeTask(taskId, { action: "edit", expression });
}

// ─────────────────────────────────────────────────────────── 运行

function runAll(): void {
  const targets = tasks.filter((task) => canStart(task.status) && !runningIds.has(task.id));
  if (!targets.length) return showToast("没有待运行的记录。", true);
  targets.forEach((task) => void runTask(task.id));
  showToast(`${targets.length} 个任务已在各自的 session 中并发启动。`);
}

/** 逐节点回调：只重绘不落盘，避免每一帧都写 localStorage。 */
function stepListener(taskId: string): StepListener {
  return (snapshot) => {
    if (!tasks.some((task) => task.id === taskId)) return;
    replaceTask(syncActiveStep(snapshot));
    renderApp();
  };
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
  const onStep = stepListener(taskId);
  try {
    const firstResult = syncActiveStep(await runtime.start(task, onStep));
    const result = await continueScenario(firstResult, onStep);
    replaceTask(result);
    showToast(result.status === "needs_human"
      ? `步骤 ${result.currentStepIndex + 1} 已暂停，等待${label("mul-div-human")}。`
      : `${result.title} 运行结束。`);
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
  const onStep = stepListener(taskId);
  try {
    const resumed = syncActiveStep(await runtime.resume(task, reply, onStep));
    const result = await continueScenario(resumed, onStep);
    replaceTask(result);
    showToast(`${label("mul-div-human")} 的处理已写入原 session，场景继续。`);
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

async function continueScenario(initial: TaskRecord, onStep: StepListener): Promise<TaskRecord> {
  let task = initial;
  while (task.status === "completed" && task.currentStepIndex < task.steps.length - 1) {
    task = advanceToNextStep(task);
    replaceTask(task);
    persistAndRender();
    task = syncActiveStep(await runtime.start(task, onStep));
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
      makeEvent("supervisor", `${label("supervisor")}推进下一步骤`, `开始步骤 ${nextIndex + 1}/${task.steps.length}：${expressionText(next.expression)}。`, "info"),
    ],
    updatedAt: new Date().toISOString(),
  };
}

// ─────────────────────────────────────────────────────────── 数据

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
  showToast("三项模块测试用例已加入挂历。");
}

function addBoundaryDemo(): void {
  const task = createTask([{ expression: { left: 9, operator: "×", right: 3 }, requestedAgent: "add-sub" }], todayIso(), "故意越权的模块测试派工");
  tasks = [task, ...tasks];
  selectedTaskId = task.id;
  persistAndRender();
  showToast(`已创建一项故意交给${label("add-sub")}的乘法模块测试用例。`);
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

// ─────────────────────────────────────────────────────────── 小工具

function statusPill(status: TaskStatus): string {
  const text: Record<TaskStatus, string> = {
    pending: "待运行", running: "运行中", needs_human: "等待人工", completed: "已完成",
    failed: "已失败", cancelled: "已取消", retry_required: "需要重试",
  };
  return `<span class="status-pill status-${status}">${text[status]}</span>`;
}

function graphIndex(task: TaskRecord): number {
  if (task.currentNode === "supervisor_intake") return 0;
  if (task.currentNode === "capability_guard") return 1;
  if (task.currentNode === "add_worker" || task.currentNode === "mul_worker") return 2;
  if (task.currentNode === "human_review" || task.status === "needs_human") return 3;
  if (isTerminal(task.status)) return 4;
  return -1;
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
  setTimeout(() => toast.remove(), 3600);
}

// ─────────────────────────────────────────────────────────── 启动
// 必须放在模块末尾：reduced-motion 下 paint() 同步执行，
// 若在 const 声明（SOP_STEPS 等）之前调用会踩 TDZ。

bindGlobalEvents();
renderApp();
