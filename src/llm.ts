import { z } from "zod";
import { PERSONAS, expectedAgent } from "./personas";
import type { AgentId, Expression, ProxySettings } from "./types";
import { expressionText } from "./types";
import { toolForOperator, type ToolName } from "./tools";

const SupervisorDecisionSchema = z.object({
  action: z.literal("assign"),
  targetAgent: z.enum(["add-sub", "mul-div"]),
  reason: z.string(),
  message: z.string(),
});
export type SupervisorDecision = z.infer<typeof SupervisorDecisionSchema>;

const WorkerDecisionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("use_tool"),
    tool: z.enum(["test_add", "test_subtract", "test_multiply", "test_divide"]),
    reason: z.string(),
    message: z.string(),
  }),
  z.object({ action: z.literal("reject"), reason: z.string(), message: z.string() }),
  z.object({ action: z.literal("needs_human"), reason: z.string(), message: z.string() }),
]);
export type WorkerDecision = z.infer<typeof WorkerDecisionSchema>;

const CloseDecisionSchema = z.object({
  action: z.literal("close"),
  summary: z.string(),
});
export type CloseDecision = z.infer<typeof CloseDecisionSchema>;

export interface LlmClient {
  supervise(expression: Expression): Promise<SupervisorDecision>;
  work(agent: Exclude<AgentId, "supervisor">, expression: Expression): Promise<WorkerDecision>;
  close(expression: Expression, status: string, result: number | null, error: string | null): Promise<CloseDecision>;
}

export class DemoLlmClient implements LlmClient {
  async supervise(expression: Expression): Promise<SupervisorDecision> {
    const targetAgent = expectedAgent(expression.operator);
    return {
      action: "assign",
      targetAgent,
      reason: `${expression.operator} 属于 ${PERSONAS[targetAgent].role} 的测试范围。`,
      message: `测试用例 ${expressionText(expression)} 已识别，交给 ${PERSONAS[targetAgent].name}。`,
    };
  }

  async work(agent: Exclude<AgentId, "supervisor">, expression: Expression): Promise<WorkerDecision> {
    if (!PERSONAS[agent].operators.includes(expression.operator)) {
      return {
        action: "reject",
        reason: `${expression.operator} 不在 ${PERSONAS[agent].role} 的职责中。`,
        message: `这不是我的职责，我不能处理 ${expressionText(expression)}。`,
      };
    }
    if (expression.operator === "÷" && expression.right === 0) {
      return {
        action: "needs_human",
        reason: "除数为 0，规则无法给出有效结果。",
        message: "除零用例超出自动判定边界，提交小乘 C1 决定修改、标记无效或结束。",
      };
    }
    return {
      action: "use_tool",
      tool: toolForOperator(expression.operator),
      reason: `该测试工具属于 ${PERSONAS[agent].role} 的授权范围。`,
      message: `我会使用 ${toolForOperator(expression.operator)} 执行用例 ${expressionText(expression)}。`,
    };
  }

  async close(expression: Expression, status: string, result: number | null, error: string | null): Promise<CloseDecision> {
    const summary = status === "completed"
      ? `测试用例 ${expressionText(expression)} 已完成${result === null ? "" : `，模块输出为 ${result}`}。`
      : `测试用例 ${expressionText(expression)} 已结束：${error ?? status}。`;
    return { action: "close", summary };
  }
}

export class ProxyLlmClient implements LlmClient {
  constructor(private readonly settings: ProxySettings) {}

  supervise(expression: Expression): Promise<SupervisorDecision> {
    return this.request(
      PERSONAS.supervisor.systemPrompt,
      `识别模块测试用例 ${expressionText(expression)}。返回 {"action":"assign","targetAgent":"add-sub|mul-div","reason":"...","message":"..."}。`,
      SupervisorDecisionSchema,
    );
  }

  work(agent: Exclude<AgentId, "supervisor">, expression: Expression): Promise<WorkerDecision> {
    return this.request(
      PERSONAS[agent].systemPrompt,
      `执行模块测试用例 ${expressionText(expression)}。只能返回 use_tool、reject 或 needs_human。use_tool 格式为 {"action":"use_tool","tool":"test_add|test_subtract|test_multiply|test_divide","reason":"...","message":"..."}。`,
      WorkerDecisionSchema,
    );
  }

  close(expression: Expression, status: string, result: number | null, error: string | null): Promise<CloseDecision> {
    return this.request(
      PERSONAS.supervisor.systemPrompt,
      `收口模块测试用例 ${expressionText(expression)}。status=${status}, module_output=${result}, error=${error ?? "无"}。返回 {"action":"close","summary":"..."}。`,
      CloseDecisionSchema,
    );
  }

  private async request<T>(system: string, user: string, schema: z.ZodType<T>): Promise<T> {
    const first = await this.fetchCompletion([
      { role: "system", content: system },
      { role: "user", content: user },
    ]);
    const parsed = safeParseJson(first, schema);
    if (parsed.success) return parsed.data;

    const repaired = await this.fetchCompletion([
      { role: "system", content: `${system}\n你上次返回的 JSON 无效。只返回 JSON，不要 Markdown。` },
      { role: "user", content: `${user}\n校验错误：${parsed.error}` },
    ]);
    const second = safeParseJson(repaired, schema);
    if (!second.success) throw new Error(`模型连续两次返回无效结构：${second.error}`);
    return second.data;
  }

  private async fetchCompletion(messages: Array<{ role: string; content: string }>): Promise<string> {
    const endpoint = resolveEndpoint(this.settings.baseUrl);
    const openRouter = isOpenRouterEndpoint(endpoint);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.settings.apiKey) headers.Authorization = `Bearer ${this.settings.apiKey}`;
    if (openRouter) {
      headers["X-OpenRouter-Title"] = "SZYZ Agent Platform";
      const origin = browserOrigin();
      if (origin) headers["HTTP-Referer"] = origin;
    }
    const response = await fetch(endpoint, {
      method: "POST",
      credentials: openRouter ? "omit" : "include",
      headers,
      body: JSON.stringify({
        model: this.settings.model,
        temperature: 0,
        max_tokens: 256,
        response_format: { type: "json_object" },
        messages,
      }),
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(formatHttpError(response.status, body, response.headers.get("Retry-After"), openRouter));
    }
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) return content.map((part) => part.text ?? "").join("");
    throw new Error("代理响应中没有 choices[0].message.content。 ");
  }
}

export function createLlmClient(settings: ProxySettings): LlmClient {
  return settings.mode === "proxy" ? new ProxyLlmClient(settings) : new DemoLlmClient();
}

function resolveEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

function isOpenRouterEndpoint(endpoint: string): boolean {
  try {
    return new URL(endpoint).hostname === "openrouter.ai";
  } catch {
    return false;
  }
}

function browserOrigin(): string | null {
  if (typeof location === "undefined" || !/^https?:$/.test(location.protocol)) return null;
  return location.origin;
}

function formatHttpError(status: number, body: string, retryAfter: string | null, openRouter: boolean): string {
  const provider = openRouter ? "OpenRouter" : "代理";
  const known: Partial<Record<number, string>> = {
    401: "密钥无效或已被撤销",
    402: "账户余额或额度不足",
    403: "密钥权限不足或请求被安全策略阻止",
    429: `请求频率受限${retryAfter ? `，约 ${retryAfter} 秒后重试` : ""}`,
    503: "当前模型暂不可用，请稍后重试或更换模型",
  };
  const message = extractProviderMessage(body);
  return `${provider} 请求失败 ${status}：${known[status] ?? message ?? "未知错误"}${known[status] && message ? `（${message}）` : ""}`;
}

function extractProviderMessage(body: string): string | null {
  try {
    const payload = JSON.parse(body) as { error?: { message?: unknown } | string };
    if (typeof payload.error === "string") return payload.error.slice(0, 240);
    if (typeof payload.error?.message === "string") return payload.error.message.slice(0, 240);
  } catch {
    // Fall through to a short plain-text response.
  }
  const plain = body.trim();
  return plain ? plain.slice(0, 240) : null;
}

function safeParseJson<T>(text: string, schema: z.ZodType<T>): { success: true; data: T } | { success: false; error: string } {
  try {
    const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    return { success: true, data: schema.parse(JSON.parse(cleaned)) };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function workerToolName(decision: WorkerDecision): ToolName | null {
  return decision.action === "use_tool" ? decision.tool : null;
}
