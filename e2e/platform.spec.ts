import { expect, test, type Page } from "@playwright/test";

const SETTINGS_KEY = "szyg:v1:settings";
const OPENROUTER_URL = "https://openrouter.ai/api/v1";

async function configure(page: Page, settings: {
  mode: "demo" | "proxy";
  baseUrl: string;
  model: string;
  apiKey: string;
}): Promise<void> {
  await page.goto("/");
  await page.evaluate(({ key, value }) => {
    localStorage.clear();
    localStorage.setItem(key, JSON.stringify(value));
  }, { key: SETTINGS_KEY, value: settings });
  await page.reload();
}

async function useDemo(page: Page): Promise<void> {
  await configure(page, {
    mode: "demo",
    baseUrl: OPENROUTER_URL,
    model: "openrouter/free",
    apiKey: "",
  });
  await expect(page.getByText("本地演示代理", { exact: true })).toBeVisible();
}

/** 新建场景在抽屉里：打开 → 提交 → 抽屉关闭。 */
async function submitComposer(page: Page): Promise<void> {
  await page.getByRole("button", { name: "新建场景" }).click();
  const composer = page.locator("#composer-dialog");
  await expect(composer).toBeVisible();
  await composer.getByRole("button", { name: "场景加入挂历" }).click();
  await expect(composer).toBeHidden();
}

test("Banner 是 SOP 规范：工序、承担方、边界与核心主张都在屏幕上", async ({ page }) => {
  await useDemo(page);
  const sop = page.locator(".sop");

  // 五道工序：④ 主线 + 人工判定支线
  await expect(sop.locator(".sop-step")).toHaveCount(5);
  await expect(sop.locator(".sop-step.is-silicon")).toHaveCount(3);
  await expect(sop.locator(".sop-step.is-platform")).toHaveCount(1);
  await expect(sop.locator(".sop-step.is-carbon")).toHaveCount(1);

  // 每道工序都写明 ✓ 能做 / ✗ 不能做；守卫工序印着整场的论点
  await expect(sop.locator(".sop-cannot")).toHaveCount(5);
  await expect(sop.locator(".sop-step.is-platform")).toContainText("模型输出不能绕过");
  await expect(sop.locator(".sop-escalation")).toContainText("仅异常");

  // 职能优先的称呼 + 职级
  for (const fn of ["测试管理", "加减模块测试", "乘除模块测试", "乘除人工判定"]) {
    await expect(sop).toContainText(fn);
  }
  for (const grade of ["M", "S0", "S1", "C1"]) {
    await expect(sop.locator(".sop-grade", { hasText: grade }).first()).toBeVisible();
  }

  // 核心主张与诚实标注
  await expect(sop).toContainText("例外沉淀回 SOP");
  await expect(sop.locator(".sop-model")).toContainText("非实测数据");
  await expect(sop.locator(".sop-counts")).toContainText("硬边界拦截");
});

test("用户运行加法模块测试，刷新后仍能看到人物分工与结果", async ({ page }) => {
  await useDemo(page);
  await page.getByRole("button", { name: "载入三项演示" }).click();
  await page.locator(".task-card").filter({ hasText: "7 + 5" }).click();

  const detail = page.locator(".detail-panel");
  await detail.getByRole("button", { name: "人工点击运行" }).click();
  await expect(detail.locator(".result-number")).toHaveText("12");
  await expect(detail).toContainText("阿监 · 小加 S0");
  await expect(page.locator(".timeline-panel")).toContainText("阿监完成收口");

  await page.reload();
  await expect(page.locator(".detail-panel .result-number")).toHaveText("12");
  await expect(page.locator(".task-card").filter({ hasText: "7 + 5" })).toContainText("已完成");
});

test("一个场景按顺序执行 3 + 5 和 7 ÷ 4", async ({ page }) => {
  await useDemo(page);
  await submitComposer(page);

  const detail = page.locator(".detail-panel");
  await expect(detail.locator(".scenario-step")).toHaveCount(2);
  await expect(detail.locator(".scenario-step").nth(0)).toContainText("3 + 5");
  await expect(detail.locator(".scenario-step").nth(1)).toContainText("7 ÷ 4");
  await detail.getByRole("button", { name: "人工点击运行" }).click();

  await expect(detail.locator(".scenario-step").nth(0)).toContainText("8");
  await expect(detail.locator(".scenario-step").nth(1)).toContainText("1.75");
  await expect(detail.locator(".result-number")).toHaveText("1.75");
  await expect(detail).toContainText("阿监 · 小加 S0 · 小乘 S1");
  await expect(page.locator(".timeline-panel")).toContainText("阿监推进下一步骤");
});

test("平台在真实页面中阻止小加 S0 测试乘法模块", async ({ page }) => {
  await useDemo(page);
  await page.getByRole("button", { name: "添加越权任务" }).click();

  const detail = page.locator(".detail-panel");
  await detail.getByRole("button", { name: "人工点击运行" }).click();
  await expect(detail).toContainText("已失败");
  await expect(detail).toContainText("小加 S0 无权测试 × 模块");

  // 拦截时刻：整宽拦截块 + 「平台强制」声明 + 行内图守卫节点转红
  const interception = detail.locator(".interception");
  await expect(interception).toBeVisible();
  await expect(interception).toContainText("由平台代码强制执行，不依赖模型自觉");
  await expect(page.locator(".bench-record.is-open .lg-node.is-blocked")).toHaveCount(1);
  await expect(page.locator(".timeline-panel")).toContainText("能力守卫拒绝越权");

  // 看点计数：硬边界拦截 0 → 1
  await expect(page.locator(".sop-counts .count.is-danger b")).toHaveText("1");
});

test("除零暂停后，人能在同一 session 修改并恢复", async ({ page }) => {
  await useDemo(page);
  await page.getByRole("button", { name: "载入三项演示" }).click();
  await page.locator(".task-card").filter({ hasText: "8 ÷ 0" }).click();

  const detail = page.locator(".detail-panel");
  const sessionFact = detail.locator(".fact").filter({ hasText: "Session" }).locator(".fact-value");
  const sessionBefore = await sessionFact.textContent();
  await detail.getByRole("button", { name: "人工点击运行" }).click();

  await expect(detail).toContainText("等待人工");
  await expect(detail.locator(".human-card")).toContainText("小乘 C1");
  await detail.locator(".human-card input[name='right']").fill("2");
  await detail.getByRole("button", { name: "修改后继续" }).click();

  await expect(detail.locator(".result-number")).toHaveText("4");
  await expect(sessionFact).toHaveText(sessionBefore ?? "");
  await expect(page.locator(".timeline-panel")).toContainText("小乘 C1 修改测试用例");
});

test("多个任务同时在各自的 LangGraph 线程中推进", async ({ page }) => {
  await useDemo(page);
  await page.getByRole("button", { name: "载入三项演示" }).click();
  await page.getByRole("button", { name: "全部运行" }).click();

  const rows = page.locator(".task-card");
  await expect(rows.filter({ hasText: "7 + 5" })).toContainText("已完成");
  await expect(rows.filter({ hasText: "7 × 5" })).toContainText("已完成");
  await expect(rows.filter({ hasText: "8 ÷ 0" })).toContainText("等待人工");

  // 每行有自己的 thread，互不相同；除零行的图停在人工判定节点
  const threads = await page.locator(".task-card .lg-thread").allTextContents();
  expect(new Set(threads).size).toBe(threads.length);
  await expect(
    page.locator(".bench-record")
      .filter({ has: page.locator(".task-card", { hasText: "8 ÷ 0" }) })
      .locator(".lg-node.is-active"),
  ).toContainText("判定");
});

test("浏览器通过可配置 API 完成完整任务，同时 Mock OpenRouter", async ({ page }) => {
  const requests: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];
  await page.route("https://openrouter.ai/**", async (route) => {
    const request = route.request();
    const body = request.postDataJSON() as {
      model: string;
      messages: Array<{ role: string; content: string }>;
    };
    requests.push({ headers: request.headers(), body });
    const prompt = body.messages.at(-1)?.content ?? "";
    const content = prompt.includes("识别模块测试用例")
      ? prompt.includes("÷")
        ? { action: "assign", targetAgent: "mul-div", reason: "除法模块属于小乘 S1", message: "交给小乘 S1" }
        : { action: "assign", targetAgent: "add-sub", reason: "加法模块属于小加 S0", message: "交给小加 S0" }
      : prompt.includes("执行模块测试用例")
        ? prompt.includes("÷")
          ? { action: "use_tool", tool: "test_divide", reason: "使用授权除法测试工具", message: "执行除法模块测试" }
          : { action: "use_tool", tool: "test_add", reason: "使用授权加法测试工具", message: "执行加法模块测试" }
        : { action: "close", summary: "任务已由阿监收口" };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }),
    });
  });

  await configure(page, {
    mode: "proxy",
    baseUrl: OPENROUTER_URL,
    model: "openrouter/free",
    apiKey: "e2e-only-key",
  });
  await submitComposer(page);
  await page.locator(".detail-panel").getByRole("button", { name: "人工点击运行" }).click();

  await expect(page.locator(".detail-panel .result-number")).toHaveText("1.75");
  expect(requests).toHaveLength(6);
  for (const request of requests) {
    expect(request.headers.authorization).toBe("Bearer e2e-only-key");
    expect(request.headers["x-openrouter-title"]).toBe("SZYZ Agent Platform");
    expect(request.body.model).toBe("openrouter/free");
  }
});
