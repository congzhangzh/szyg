import { describe, expect, it } from "vitest";
import { WorkflowRuntime } from "./graph";
import { DemoLlmClient } from "./llm";
import type { AgentId, Expression, TaskRecord } from "./types";

function task(
  expression: Expression,
  requestedAgent: AgentId | null = null,
): TaskRecord {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  return {
    id: `task_${id}`,
    sessionId: `thread_${id}`,
    previousSessionIds: [],
    title: "测试任务",
    steps: [{
      id: `step_${id}`,
      expression,
      requestedAgent,
      status: "pending",
      assignedAgent: null,
      result: null,
      outcome: null,
      error: null,
      transitionCount: 0,
      llmCallCount: 0,
      retryCount: 0,
    }],
    currentStepIndex: 0,
    expression,
    plannedFor: now.slice(0, 10),
    status: "pending",
    currentNode: "pending",
    assignedAgent: null,
    requestedAgent,
    participants: [],
    events: [],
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

describe("测试团队工作流", () => {
  it("阿监把加法模块用例交给小加 S0 并收口", async () => {
    const result = await new WorkflowRuntime(new DemoLlmClient()).start(
      task({ left: 7, operator: "+", right: 5 }),
    );

    expect(result.status).toBe("completed");
    expect(result.outcome).toBe("success");
    expect(result.assignedAgent).toBe("add-sub");
    expect(result.participants).toEqual(["supervisor", "add-sub"]);
    expect(result.result).toBe(12);
    expect(result.events.some((event) => event.title === "阿监完成收口")).toBe(true);
  });

  it("阿监把乘法模块用例交给小乘 S1", async () => {
    const result = await new WorkflowRuntime(new DemoLlmClient()).start(
      task({ left: 7, operator: "×", right: 5 }),
    );

    expect(result.status).toBe("completed");
    expect(result.assignedAgent).toBe("mul-div");
    expect(result.result).toBe(35);
  });

  it("平台硬性阻止小加 S0 测试乘法模块", async () => {
    const result = await new WorkflowRuntime(new DemoLlmClient()).start(
      task({ left: 9, operator: "×", right: 3 }, "add-sub"),
    );

    expect(result.status).toBe("failed");
    expect(result.result).toBeNull();
    expect(result.error).toContain("无权测试 × 模块");
    expect(result.events.some((event) => event.title === "能力守卫拒绝越权")).toBe(true);
  });

  it("除零时暂停并等待人，而不是让智能体反复思考", async () => {
    const runtime = new WorkflowRuntime(new DemoLlmClient());
    const result = await runtime.start(task({ left: 8, operator: "÷", right: 0 }));

    expect(result.status).toBe("needs_human");
    expect(result.currentNode).toBe("human_review");
    expect(result.humanRequest?.kind).toBe("module_test_exception");
    expect(result.participants).toContain("mul-div-human");
    expect(result.transitionCount).toBeLessThanOrEqual(8);
    expect(result.llmCallCount).toBeLessThanOrEqual(4);
  });

  it("人修改表达式后在原 session 恢复并完成", async () => {
    const runtime = new WorkflowRuntime(new DemoLlmClient());
    const initial = task({ left: 8, operator: "÷", right: 0 });
    const paused = await runtime.start(initial);
    const resumed = await runtime.resume(paused, {
      action: "edit",
      expression: { left: 8, operator: "÷", right: 2 },
    });

    expect(resumed.sessionId).toBe(initial.sessionId);
    expect(resumed.status).toBe("completed");
    expect(resumed.outcome).toBe("success");
    expect(resumed.result).toBe(4);
    expect(resumed.retryCount).toBe(1);
    expect(resumed.events.some((event) => event.title === "小乘 C1 修改测试用例")).toBe(true);
  });
});
