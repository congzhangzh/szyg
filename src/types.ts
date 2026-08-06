import { z } from "zod";

export const OperatorSchema = z.enum(["+", "-", "×", "÷"]);
export type Operator = z.infer<typeof OperatorSchema>;

export const AgentIdSchema = z.enum(["supervisor", "add-sub", "mul-div"]);
export type AgentId = z.infer<typeof AgentIdSchema>;

export const ParticipantIdSchema = z.enum(["supervisor", "add-sub", "mul-div", "mul-div-human"]);
export type ParticipantId = z.infer<typeof ParticipantIdSchema>;

export const TaskStatusSchema = z.enum([
  "pending",
  "running",
  "needs_human",
  "completed",
  "failed",
  "cancelled",
  "retry_required",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const ExpressionSchema = z.object({
  left: z.number().finite(),
  operator: OperatorSchema,
  right: z.number().finite(),
});
export type Expression = z.infer<typeof ExpressionSchema>;

export const TimelineEventSchema = z.object({
  id: z.string(),
  at: z.string(),
  actor: z.enum(["platform", "supervisor", "add-sub", "mul-div", "mul-div-human", "human"]),
  title: z.string(),
  detail: z.string(),
  tone: z.enum(["neutral", "info", "success", "warning", "danger"]),
});
export type TimelineEvent = z.infer<typeof TimelineEventSchema>;

export const HumanRequestSchema = z.object({
  kind: z.enum(["arithmetic_exception", "module_test_exception"]),
  question: z.string(),
  detail: z.string(),
});
export type HumanRequest = z.infer<typeof HumanRequestSchema>;

export const HumanReplySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), expression: ExpressionSchema }),
  z.object({ action: z.literal("mark_invalid") }),
  z.object({ action: z.literal("cancel") }),
]);
export type HumanReply = z.infer<typeof HumanReplySchema>;

export const TestStepSchema = z.object({
  id: z.string(),
  expression: ExpressionSchema,
  requestedAgent: AgentIdSchema.nullable(),
  status: TaskStatusSchema,
  assignedAgent: AgentIdSchema.nullable(),
  result: z.number().nullable(),
  outcome: z.enum(["success", "invalid", "failed", "cancelled"]).nullable(),
  error: z.string().nullable(),
  transitionCount: z.number().int().nonnegative(),
  llmCallCount: z.number().int().nonnegative(),
  retryCount: z.number().int().nonnegative(),
});
export type TestStep = z.infer<typeof TestStepSchema>;

export const TaskRecordSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  previousSessionIds: z.array(z.string()).default([]),
  title: z.string(),
  steps: z.array(TestStepSchema).default([]),
  currentStepIndex: z.number().int().nonnegative().default(0),
  expression: ExpressionSchema,
  plannedFor: z.string(),
  status: TaskStatusSchema,
  currentNode: z.string(),
  assignedAgent: AgentIdSchema.nullable(),
  requestedAgent: AgentIdSchema.nullable(),
  participants: z.array(ParticipantIdSchema),
  events: z.array(TimelineEventSchema),
  result: z.number().nullable(),
  outcome: z.enum(["success", "invalid", "failed", "cancelled"]).nullable(),
  error: z.string().nullable(),
  humanRequest: HumanRequestSchema.nullable(),
  transitionCount: z.number().int().nonnegative(),
  llmCallCount: z.number().int().nonnegative(),
  retryCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TaskRecord = z.infer<typeof TaskRecordSchema>;

export const ProxySettingsSchema = z.object({
  mode: z.enum(["demo", "proxy"]),
  baseUrl: z.string(),
  model: z.string(),
  apiKey: z.string().default(""),
});
export type ProxySettings = z.infer<typeof ProxySettingsSchema>;

export function expressionText(expression: Expression): string {
  return `${formatNumber(expression.left)} ${expression.operator} ${formatNumber(expression.right)}`;
}

export function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(8)));
}

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

export function makeEvent(
  actor: TimelineEvent["actor"],
  title: string,
  detail: string,
  tone: TimelineEvent["tone"] = "neutral",
): TimelineEvent {
  return {
    id: makeId("evt"),
    at: new Date().toISOString(),
    actor,
    title,
    detail,
    tone,
  };
}
