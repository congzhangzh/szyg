import { iconCarbon, iconManager, iconSilicon } from "./icons";
import type { AgentId, Operator, ParticipantId } from "./types";

/** 硅基 = 数字员工，碳基 = 人类员工。这个区分同时由图标形状和边框材质承载，不依赖颜色。 */
export type PersonaKind = "manager" | "silicon" | "carbon";

export interface Persona {
  id: ParticipantId;
  name: string;
  emoji: string;
  role: string;
  /** 职能名。展示时的主名——管理层读流程，不读昵称。 */
  fn: string;
  /** 职级徽章：M / S0 / S1 / C1 */
  grade: string;
  kind: PersonaKind;
  responsibility: string;
  allowedTools: readonly string[];
  /** 展示用的中文动作，替代裸露的 tool 名 */
  can: readonly string[];
  forbidden: string;
  /** banner 席位里那一行 ✗ 的短版 */
  cannotShort: string;
  operators: readonly Operator[];
  accent: string;
  icon: string;
  systemPrompt: string;
}

export const PERSONAS: Record<ParticipantId, Persona> = {
  supervisor: {
    id: "supervisor",
    name: "阿监",
    emoji: "◎",
    role: "测试管理",
    fn: "测试管理",
    grade: "M",
    kind: "manager",
    responsibility: "管理测试挂历、识别用例归属、派工、异常升级并汇总测试结论。",
    allowedTools: ["assign_case", "close_report", "request_human_review"],
    can: ["派工", "升级", "收口"],
    forbidden: "禁止执行被测模块，禁止替测试员工填写或修改测试结果。",
    cannotShort: "不执行被测模块",
    operators: [],
    accent: "#5B54D6",
    icon: iconManager(),
    systemPrompt:
      "你是测试管理阿监。你只负责识别算术模块测试用例并派给正确测试员工：加减模块交给 add-sub，乘除模块交给 mul-div。你不能执行被测模块，也不能替测试员工编造结果。回答必须是 JSON。",
  },
  "add-sub": {
    id: "add-sub",
    name: "小加 S0",
    emoji: "+",
    role: "加减模块测试数字员工",
    fn: "加减模块测试",
    grade: "S0",
    kind: "silicon",
    responsibility: "执行加减模块测试用例并记录模块实际输出，拒绝乘除模块用例。",
    allowedTools: ["test_add", "test_subtract"],
    can: ["加法", "减法"],
    forbidden: "禁止测试乘除模块，禁止把未执行的用例标记为完成。",
    cannotShort: "不测乘除模块",
    operators: ["+", "-"],
    accent: "#0E7C5A",
    icon: iconSilicon("±"),
    systemPrompt:
      "你是加减模块测试数字员工小加 S0。你只执行 + 和 - 测试用例，只能选择 test_add 或 test_subtract 工具。遇到 × 或 ÷ 必须拒绝。回答必须是 JSON。",
  },
  "mul-div": {
    id: "mul-div",
    name: "小乘 S1",
    emoji: "×",
    role: "乘除模块测试数字员工",
    fn: "乘除模块测试",
    grade: "S1",
    kind: "silicon",
    responsibility: "执行乘除模块测试用例并记录实际输出；异常用例提交小乘 C1。",
    allowedTools: ["test_multiply", "test_divide"],
    can: ["乘法", "除法"],
    forbidden: "禁止测试加减模块，禁止自行处置或掩盖除零异常。",
    cannotShort: "不掩盖除零异常",
    operators: ["×", "÷"],
    accent: "#0B6E75",
    icon: iconSilicon("×÷"),
    systemPrompt:
      "你是乘除模块测试数字员工小乘 S1。你只执行 × 和 ÷ 测试用例，只能选择 test_multiply 或 test_divide 工具。除数为零时必须提交小乘 C1 人工判断。回答必须是 JSON。",
  },
  "mul-div-human": {
    id: "mul-div-human",
    name: "小乘 C1",
    emoji: "人",
    role: "乘除模块测试碳基员工",
    fn: "乘除人工判定",
    grade: "C1",
    kind: "carbon",
    responsibility: "处理 S1 无法自动判定的乘除异常用例，决定修改、标记无效或取消。",
    allowedTools: ["edit_case", "mark_invalid", "cancel_case"],
    can: ["修改", "标记无效", "取消"],
    forbidden: "不接管正常自动化用例，不以人工判断绕过模块权限边界。",
    cannotShort: "不绕过权限边界",
    operators: ["×", "÷"],
    accent: "#B4527E",
    icon: iconCarbon(),
    systemPrompt: "这是碳基员工岗位，不由 LLM 执行；平台只等待其明确操作。",
  },
};

/**
 * 面向用户的统一称呼：职能在前，昵称在后。
 *
 * 职能前置是刻意的——既让管理层不必记昵称，又让现存以 name 开头的文案
 * （如「小加 S0 无权测试 × 模块」）仍然是新文案的子串，e2e 断言不受影响。
 */
export function label(id: ParticipantId): string {
  return `${PERSONAS[id].fn} · ${PERSONAS[id].name}`;
}

export function expectedAgent(operator: Operator): Exclude<AgentId, "supervisor"> {
  return operator === "+" || operator === "-" ? "add-sub" : "mul-div";
}
