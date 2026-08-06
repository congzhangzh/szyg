# 小队 · 数字员工平台原型

一个纯浏览器的 LangGraph.js 单页原型，用最简单的计算任务展示三个人物的责任边界、状态流转与人工介入。

## 人物与流程

- **阿监（监督管理智能体）**：识别任务、派工、异常升级和收口；没有计算工具。
- **小加（加减专员）**：只能使用 `add`、`subtract`。
- **小乘（乘除专员）**：只能使用 `multiply`、`divide`；除数为 0 时必须请求人工。
- 平台的能力守卫会再次检查人物和工具权限，模型输出不能绕过边界。
- 每个任务最多 4 次模型调用、8 次状态转换、1 次人工修改，避免流程死循环。

页面同时显示人物卡片、测试挂历、LangGraph 当前状态、结构化互动记录。任务和历史保存在 `localStorage`；LangGraph 的内存 checkpoint 只在当前页面生命周期内有效，刷新后需要新建 session 重试。

## 本地运行

需要 Node.js 24 LTS。Node 只用于安装依赖和 Vite 构建，不是运行时后端。

```bash
npm install
npm run dev
```

打开终端显示的本地地址即可。首次体验可点击“载入三项演示”，再逐项点击运行；“添加越权任务”会故意把乘法派给小加，用来验证硬边界。

```bash
npm test
npm run build
```

真实浏览器 E2E 使用 Playwright。默认优先复用 `/usr/bin/chromium`；其他环境可先运行 `npx playwright install chromium`，或通过 `PLAYWRIGHT_CHROMIUM_PATH` 指定浏览器：

```bash
npm run test:e2e
npm run test:all
```

E2E 会在 Chromium 中完成任务点击、越权阻止、除零人工恢复、刷新持久化和兼容 API 请求。模型网络请求在浏览器层 Mock，不使用真实密钥，也不产生模型费用。

构建结果位于 `dist/`，可以部署到任意静态文件服务。

## 模型连接配置

页面提供三个供应商无关的配置字段：API 地址、模型名和 API Key。默认预填 OpenRouter：

```text
地址：https://openrouter.ai/api/v1
模型：openrouter/free
```

`openrouter/free` 会在当前可用的免费模型中选择满足请求能力的模型，适合验证原型；免费模型的可用性、延迟与限额并不适合生产。你也可以将模型名改为任意 OpenRouter model slug。

未来更换自有模型时，将地址和模型名改成自有 OpenAI-compatible 服务即可。API Key 可留空，以支持信任网络中的免鉴权模型。三个字段会作为浏览器本地配置一并保存在 `localStorage`；具体密钥不会硬编码进源码或构建产物。

## 当前原型边界

- 没有应用后端、账号系统、数据库和多人实时协作。
- “互动与流转记录”只模拟共享任务表；未来可将同一套任务字段映射到飞书多维表格。
- 本地演示模式使用确定性人物客户端，不依赖网络；兼容 API 模式仍会经过相同的平台能力守卫和工具权限检查。
