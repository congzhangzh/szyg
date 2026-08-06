import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const configuredBrowser = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const systemChromium = "/usr/bin/chromium";
const executablePath = configuredBrowser
  || (existsSync(systemChromium) ? systemChromium : undefined);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:4174",
    headless: true,
    // 测试不需要演示节奏：关掉 View Transitions 和逐节点延迟，
    // 也避免 ::view-transition 覆盖层干扰可操作性判定
    contextOptions: { reducedMotion: "reduce" },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    launchOptions: {
      executablePath,
      args: ["--no-sandbox"],
    },
  },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 4174 --strictPort",
    url: "http://127.0.0.1:4174",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
