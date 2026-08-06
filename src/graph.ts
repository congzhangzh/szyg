import {
  END,
  MemorySaver,
  START,
  StateGraph,
  StateSchema,
} from "@langchain/langgraph";
import { z } from "zod";
import type { LlmClient } from "./llm";
import { expectedAgent, label } from "./personas";
import {
  AgentIdSchema,
  ExpressionSchema,
  HumanReplySchema,
  HumanRequestSchema,
  ParticipantIdSchema,
  TaskStatusSchema,
  TimelineEventSchema,
  expressionText,
  makeEvent,
  type AgentId,
  type HumanReply,
  type ParticipantId,
  type TaskRecord,
} from "./types";
import { executeTool, isToolAllowed, toolForOperator } from "./tools";

const WorkflowState = new StateSchema({
  taskId: z.string(),
  sessionId: z.string(),
  expression: ExpressionSchema,
  status: TaskStatusSchema,
  currentNode: z.string(),
  assignedAgent: AgentIdSchema.nullable(),
  requestedAgent: AgentIdSchema.nullable(),
  participants: z.array(ParticipantIdSchema).default((): ParticipantId[] => ["supervisor"]),
  events: z.array(TimelineEventSchema).default(() => []),
  result: z.number().nullable(),
  outcome: z.enum(["success", "invalid", "failed", "cancelled"]).nullable(),
  error: z.string().nullable(),
  humanRequest: HumanRequestSchema.nullable(),
  humanReply: HumanReplySchema.nullable(),
  transitionCount: z.number().int().nonnegative(),
  llmCallCount: z.number().int().nonnegative(),
  retryCount: z.number().int().nonnegative(),
});

type WorkflowValues = typeof WorkflowState.State;
type WorkflowOutput = WorkflowValues;

const MAX_TRANSITIONS = 8;
const MAX_LLM_CALLS = 4;

/** 每经过一个图节点回调一次，让 UI 能逐节点渲染而不是等整步跑完。 */
export type StepListener = (task: TaskRecord) => void;

export class WorkflowRuntime {
  private readonly graph;

  /**
   * @param paceMs 每个节点之间的节奏延迟。演示模式下 DemoLlmClient 零耗时，
   *   整步在微秒内跑完，图会直接跳到终态——这个延迟是让人看清流程的，
   *   在演示里节奏是功能不是缺陷。0 表示不限速（真实 API 自带网络延迟）。
   */
  constructor(llm: LlmClient, private readonly paceMs = 0) {
    this.graph = buildGraph(llm, new MemorySaver());
  }

  async start(task: TaskRecord, onStep?: StepListener): Promise<TaskRecord> {
    const initial: WorkflowValues = {
      taskId: task.id,
      sessionId: task.sessionId,
      expression: task.expression,
      status: "running",
      currentNode: "supervisor_intake",
      assignedAgent: null,
      requestedAgent: task.requestedAgent,
      participants: uniqueParticipants([...task.participants, "supervisor"]),
      events: [
        ...task.events,
        makeEvent("platform", "测试用例启动", `创建运行 session ${shortId(task.sessionId)}。`, "info"),
      ],
      result: null,
      outcome: null,
      error: null,
      humanRequest: null,
      humanReply: null,
      transitionCount: 0,
      llmCallCount: 0,
      retryCount: task.retryCount,
    };
    return this.run(task, initial, onStep);
  }

  async resume(task: TaskRecord, reply: HumanReply, onStep?: StepListener): Promise<TaskRecord> {
    const input: WorkflowValues = {
      taskId: task.id,
      sessionId: task.sessionId,
      expression: task.expression,
      status: task.status,
      currentNode: task.currentNode,
      assignedAgent: task.assignedAgent,
      requestedAgent: task.requestedAgent,
      participants: task.participants,
      events: task.events,
      result: task.result,
      outcome: task.outcome,
      error: task.error,
      humanRequest: task.humanRequest,
      humanReply: reply,
      transitionCount: task.transitionCount,
      llmCallCount: task.llmCallCount,
      retryCount: task.retryCount,
    };
    return this.run(task, input, onStep);
  }

  /**
   * 没有监听者时走原来的原子 invoke；有监听者时改用 stream，
   * 每个节点产出后回调一次，这样每个任务行的 LangGraph 图才会逐节点点亮。
   * 本图不使用 interrupt()，needs_human 是靠条件边走到 END 的，
   * 所以 stream 与 invoke 的终态完全一致。
   */
  private async run(task: TaskRecord, input: WorkflowValues, onStep?: StepListener): Promise<TaskRecord> {
    const config = this.config(task.sessionId);
    if (!onStep) {
      return mergeOutput(task, await this.graph.invoke(input, config) as WorkflowOutput);
    }
    let latest: WorkflowOutput | null = null;
    let first = true;
    for await (const chunk of await this.graph.stream(input, { ...config, streamMode: "values" })) {
      latest = chunk as WorkflowOutput;
      // 第一帧是输入态本身，没有新信息，不必为它停顿。
      if (!first && this.paceMs > 0) await sleep(this.paceMs);
      first = false;
      onStep(mergeOutput(task, latest));
    }
    return latest ? mergeOutput(task, latest) : task;
  }

  private config(threadId: string) {
    return { configurable: { thread_id: threadId } };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildGraph(llm: LlmClient, checkpointer: MemorySaver) {
  const supervisorIntake: typeof WorkflowState.Node = async (state) => {
    if (budgetExceeded(state)) return failForBudget(state, `${label("supervisor")}受理`);
    try {
      const decision = await llm.supervise(state.expression);
      const assignedAgent = state.requestedAgent ?? decision.targetAgent;
      const requestedDetail = state.requestedAgent
        ? `人工指定 ${label(state.requestedAgent)}；阿监建议 ${label(decision.targetAgent)}。`
        : decision.message;
      return {
        assignedAgent,
        participants: uniqueParticipants([...state.participants, assignedAgent]),
        currentNode: "capability_guard",
        transitionCount: state.transitionCount + 1,
        llmCallCount: state.llmCallCount + 1,
        events: [
          ...state.events,
          makeEvent("supervisor", `${label("supervisor")}完成派工`, requestedDetail, "info"),
        ],
      };
    } catch (error) {
      return failUpdate(state, `${label("supervisor")}无法识别测试用例`, errorMessage(error), true);
    }
  };

  const capabilityGuard: typeof WorkflowState.Node = (state) => {
    const expected = expectedAgent(state.expression.operator);
    if (state.assignedAgent !== expected) {
      const chosen = state.assignedAgent ? label(state.assignedAgent) : "未知人物";
      const detail = `${chosen} 无权测试 ${state.expression.operator} 模块。该用例应由 ${label(expected)} 负责。`;
      return {
        status: "failed",
        outcome: "failed",
        error: detail,
        currentNode: "supervisor_close",
        transitionCount: state.transitionCount + 1,
        events: [...state.events, makeEvent("platform", "能力守卫拒绝越权", detail, "danger")],
      };
    }
    return {
      currentNode: state.assignedAgent === "add-sub" ? "add_worker" : "mul_worker",
      transitionCount: state.transitionCount + 1,
      events: [
        ...state.events,
        makeEvent(
          "platform",
          "能力边界通过",
          `${label(state.assignedAgent)} 获得本模块测试授权。`,
          "success",
        ),
      ],
    };
  };

  const addWorker = makeWorkerNode("add-sub", llm);
  const mulWorker = makeWorkerNode("mul-div", llm);

  const humanReview = (state: WorkflowValues) => {
    const reply = state.humanReply;
    if (!reply) {
      return {
        status: "needs_human" as const,
        currentNode: "human_review",
      };
    }
    if (reply.action === "cancel") {
      return {
        status: "cancelled" as const,
        outcome: "cancelled" as const,
        error: "测试用例由小乘 C1 取消。",
        humanRequest: null,
        humanReply: null,
        currentNode: "supervisor_close",
        transitionCount: state.transitionCount + 1,
        events: [...state.events, makeEvent("mul-div-human", `${label("mul-div-human")} 取消用例`, "该测试用例不再继续执行。", "warning")],
      };
    }
    if (reply.action === "mark_invalid") {
      return {
        status: "completed" as const,
        outcome: "invalid" as const,
        error: null,
        humanRequest: null,
        humanReply: null,
        currentNode: "supervisor_close",
        transitionCount: state.transitionCount + 1,
        events: [
          ...state.events,
          makeEvent("mul-div-human", "标记为无效测试输入", `${expressionText(state.expression)} 不再进入模块执行。`, "success"),
        ],
      };
    }
    if (state.retryCount >= 1) {
      return {
        ...failUpdate(state, "修改次数已用完", "每项任务最多允许一次人工修改。", false),
        humanReply: null,
      };
    }
    return {
      expression: reply.expression,
      assignedAgent: null,
      requestedAgent: null,
      status: "running" as const,
      result: null,
      outcome: null,
      error: null,
      humanRequest: null,
      humanReply: null,
      retryCount: state.retryCount + 1,
      currentNode: "supervisor_intake",
      transitionCount: state.transitionCount + 1,
      events: [
        ...state.events,
        makeEvent("mul-div-human", `${label("mul-div-human")} 修改测试用例`, `新用例为 ${expressionText(reply.expression)}。`, "info"),
      ],
    };
  };

  const supervisorClose: typeof WorkflowState.Node = async (state) => {
    let status = state.status;
    let outcome = state.outcome;
    if (status === "running" && state.result !== null) {
      status = "completed";
      outcome = "success";
    }
    let summary = status === "completed"
      ? `测试用例 ${expressionText(state.expression)} 已完成。`
      : `测试用例 ${expressionText(state.expression)} 以 ${status} 状态结束。`;
    let llmCallCount = state.llmCallCount;
    if (llmCallCount < MAX_LLM_CALLS) {
      try {
        const decision = await llm.close(state.expression, status, state.result, state.error);
        summary = decision.summary;
        llmCallCount += 1;
      } catch (error) {
        summary += ` 阿监摘要失败：${errorMessage(error)}`;
      }
    }
    return {
      status,
      outcome,
      humanRequest: null,
      currentNode: status === "completed" ? "completed" : status,
      transitionCount: state.transitionCount + 1,
      llmCallCount,
      events: [
        ...state.events,
        makeEvent("supervisor", `${label("supervisor")}完成收口`, summary, status === "completed" ? "success" : "warning"),
      ],
    };
  };

  return new StateGraph(WorkflowState)
    .addNode("supervisor_intake", supervisorIntake)
    .addNode("capability_guard", capabilityGuard)
    .addNode("add_worker", addWorker)
    .addNode("mul_worker", mulWorker)
    .addNode("human_review", humanReview)
    .addNode("supervisor_close", supervisorClose)
    .addConditionalEdges(
      START,
      (state) => state.status === "needs_human" && state.humanReply !== null
        ? "human_review"
        : "supervisor_intake",
      ["supervisor_intake", "human_review"],
    )
    .addConditionalEdges(
      "supervisor_intake",
      (state) => state.status === "failed" ? "supervisor_close" : "capability_guard",
      ["capability_guard", "supervisor_close"],
    )
    .addConditionalEdges(
      "capability_guard",
      (state) => {
        if (state.status === "failed") return "supervisor_close";
        return state.assignedAgent === "add-sub" ? "add_worker" : "mul_worker";
      },
      ["add_worker", "mul_worker", "supervisor_close"],
    )
    .addConditionalEdges(
      "add_worker",
      (state) => state.status === "needs_human" ? "human_review" : "supervisor_close",
      ["human_review", "supervisor_close"],
    )
    .addConditionalEdges(
      "mul_worker",
      (state) => state.status === "needs_human" ? "human_review" : "supervisor_close",
      ["human_review", "supervisor_close"],
    )
    .addConditionalEdges(
      "human_review",
      (state) => {
        if (state.currentNode === "supervisor_intake") return "supervisor_intake";
        if (state.currentNode === "supervisor_close") return "supervisor_close";
        return END;
      },
      ["supervisor_intake", "supervisor_close", END],
    )
    .addEdge("supervisor_close", END)
    .compile({ checkpointer });
}

function makeWorkerNode(agent: Exclude<AgentId, "supervisor">, llm: LlmClient): typeof WorkflowState.Node {
  return async (state) => {
    if (budgetExceeded(state)) return failForBudget(state, label(agent));
    try {
      const decision = await llm.work(agent, state.expression);
      const base = {
        llmCallCount: state.llmCallCount + 1,
        transitionCount: state.transitionCount + 1,
      };
      if (decision.action === "reject") {
        return {
          ...base,
          status: "failed" as const,
          outcome: "failed" as const,
          error: decision.reason,
          currentNode: "supervisor_close",
          events: [...state.events, makeEvent(agent, `${label(agent)} 拒绝测试用例`, decision.message, "danger")],
        };
      }
      if (decision.action === "needs_human") {
        return humanRequestUpdate(state, agent, decision.message, decision.reason, base);
      }
      const expectedTool = toolForOperator(state.expression.operator);
      if (decision.tool !== expectedTool || !isToolAllowed(agent, decision.tool)) {
        const detail = `${label(agent)} 尝试使用未授权工具 ${decision.tool}，平台已阻止。`;
        return {
          ...base,
          status: "failed" as const,
          outcome: "failed" as const,
          error: detail,
          currentNode: "supervisor_close",
          events: [...state.events, makeEvent("platform", "工具权限拒绝", detail, "danger")],
        };
      }
      const toolResult = executeTool(decision.tool, state.expression);
      if (!toolResult.ok) {
        return humanRequestUpdate(state, agent, decision.message, toolResult.error ?? decision.reason, base);
      }
      return {
        ...base,
        result: toolResult.value,
        status: "running" as const,
        error: null,
        currentNode: "supervisor_close",
        events: [
          ...state.events,
          makeEvent(
            agent,
            `${label(agent)} 完成模块测试`,
            `${decision.message} 模块实际输出 ${toolResult.value}。`,
            "success",
          ),
        ],
      };
    } catch (error) {
      return failUpdate(state, `${label(agent)} 执行失败`, errorMessage(error), true);
    }
  };
}

function humanRequestUpdate(
  state: WorkflowValues,
  agent: Exclude<AgentId, "supervisor">,
  message: string,
  detail: string,
  counters: { llmCallCount: number; transitionCount: number },
) {
  return {
    ...counters,
    status: "needs_human" as const,
    error: detail,
    humanRequest: {
      kind: "module_test_exception" as const,
      question: `小乘 C1 如何处理用例 ${expressionText(state.expression)}？`,
      detail,
    },
    participants: uniqueParticipants([...state.participants, "mul-div-human"]),
    currentNode: "human_review",
    events: [...state.events, makeEvent(agent, `${label(agent)} 提交小乘 C1`, message, "warning")],
  };
}

function budgetExceeded(state: WorkflowValues): boolean {
  return state.transitionCount >= MAX_TRANSITIONS || state.llmCallCount >= MAX_LLM_CALLS;
}

function failForBudget(state: WorkflowValues, actor: string) {
  return failUpdate(state, `${actor} 已停止`, "任务达到模型调用或状态转换上限。", false);
}

function failUpdate(state: WorkflowValues, title: string, detail: string, countLlm: boolean) {
  return {
    status: "failed" as const,
    outcome: "failed" as const,
    error: detail,
    humanRequest: null,
    currentNode: "supervisor_close",
    transitionCount: state.transitionCount + 1,
    llmCallCount: state.llmCallCount + (countLlm ? 1 : 0),
    events: [...state.events, makeEvent("platform", title, detail, "danger")],
  };
}

function mergeOutput(task: TaskRecord, output: WorkflowOutput): TaskRecord {
  return {
    ...task,
    expression: output.expression,
    status: output.status,
    currentNode: output.currentNode,
    assignedAgent: output.assignedAgent,
    requestedAgent: output.requestedAgent,
    participants: output.participants,
    events: output.events,
    result: output.result,
    outcome: output.outcome,
    error: output.error,
    humanRequest: output.humanRequest,
    transitionCount: output.transitionCount,
    llmCallCount: output.llmCallCount,
    retryCount: output.retryCount,
    updatedAt: new Date().toISOString(),
  };
}

function uniqueParticipants(agents: ParticipantId[]): ParticipantId[] {
  return [...new Set(agents)];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function shortId(id: string): string {
  return id.split("_").at(-1)?.slice(0, 8) ?? id.slice(0, 8);
}
