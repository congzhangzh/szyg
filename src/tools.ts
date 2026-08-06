import type { AgentId, Expression, Operator } from "./types";

export type ToolName = "test_add" | "test_subtract" | "test_multiply" | "test_divide";

export interface ToolResult {
  ok: boolean;
  value: number | null;
  error: string | null;
}

const OPERATOR_TO_TOOL: Record<Operator, ToolName> = {
  "+": "test_add",
  "-": "test_subtract",
  "×": "test_multiply",
  "÷": "test_divide",
};

const AGENT_TOOLS: Record<Exclude<AgentId, "supervisor">, readonly ToolName[]> = {
  "add-sub": ["test_add", "test_subtract"],
  "mul-div": ["test_multiply", "test_divide"],
};

export function toolForOperator(operator: Operator): ToolName {
  return OPERATOR_TO_TOOL[operator];
}

export function isToolAllowed(agent: AgentId, tool: ToolName): boolean {
  return agent !== "supervisor" && AGENT_TOOLS[agent].includes(tool);
}

export function executeTool(tool: ToolName, expression: Expression): ToolResult {
  const { left, right } = expression;
  switch (tool) {
    case "test_add":
      return { ok: true, value: left + right, error: null };
    case "test_subtract":
      return { ok: true, value: left - right, error: null };
    case "test_multiply":
      return { ok: true, value: left * right, error: null };
    case "test_divide":
      if (right === 0) {
        return { ok: false, value: null, error: "除数为 0，无法在现有规则下继续。" };
      }
      return { ok: true, value: left / right, error: null };
  }
}
