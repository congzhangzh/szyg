import { ProxySettingsSchema, TaskRecordSchema, type ProxySettings, type TaskRecord } from "./types";

const TASKS_KEY = "szyg:v1:tasks";
const SETTINGS_KEY = "szyg:v1:settings";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const OPENROUTER_DEFAULT_MODEL = "openrouter/free";

// 默认走本地确定性演示：全新浏览器里 proxy + 空 key 会在第一次运行时
// 向 OpenRouter 发无鉴权请求并 401。演示现场不能有这种雷。
const DEFAULT_SETTINGS: ProxySettings = {
  mode: "demo",
  baseUrl: OPENROUTER_BASE_URL,
  model: OPENROUTER_DEFAULT_MODEL,
  apiKey: "",
};

export function loadTasks(): TaskRecord[] {
  try {
    const raw = localStorage.getItem(TASKS_KEY);
    if (!raw) return [];
    const value = JSON.parse(raw) as unknown[];
    return value.flatMap((item) => {
      const parsed = TaskRecordSchema.safeParse(item);
      if (!parsed.success) return [];
      if (parsed.data.steps.length === 0) {
        parsed.data.steps = [{
          id: `step_legacy_${parsed.data.id}`,
          expression: parsed.data.expression,
          requestedAgent: parsed.data.requestedAgent,
          status: parsed.data.status,
          assignedAgent: parsed.data.assignedAgent,
          result: parsed.data.result,
          outcome: parsed.data.outcome,
          error: parsed.data.error,
          transitionCount: parsed.data.transitionCount,
          llmCallCount: parsed.data.llmCallCount,
          retryCount: parsed.data.retryCount,
        }];
        parsed.data.currentStepIndex = 0;
      }
      if (parsed.data.status === "running" || parsed.data.status === "needs_human") {
        parsed.data.status = "retry_required";
        parsed.data.currentNode = "retry_required";
        parsed.data.humanRequest = null;
        const activeStep = parsed.data.steps[parsed.data.currentStepIndex];
        if (activeStep) activeStep.status = "retry_required";
      }
      return [parsed.data];
    });
  } catch {
    return [];
  }
}

export function saveTasks(tasks: TaskRecord[]): void {
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
}

export function clearTasks(): void {
  localStorage.removeItem(TASKS_KEY);
}

export function loadSettings(): ProxySettings {
  try {
    const parsed = ProxySettingsSchema.safeParse(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null"));
    if (!parsed.success) return DEFAULT_SETTINGS;
    return {
      ...parsed.data,
      baseUrl: parsed.data.baseUrl || OPENROUTER_BASE_URL,
      model: parsed.data.model || OPENROUTER_DEFAULT_MODEL,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: ProxySettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}
