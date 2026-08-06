import { afterEach, describe, expect, it, vi } from "vitest";
import { ProxyLlmClient } from "./llm";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OpenRouter 客户端", () => {
  it("调用官方 chat completions 并携带临时 Bearer 令牌和应用标识", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            action: "assign",
            targetAgent: "add-sub",
            reason: "加法模块属于小加 S0",
            message: "交给小加 S0",
          }),
        },
      }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("location", new URL("http://127.0.0.1:4173/"));

    const client = new ProxyLlmClient({
      mode: "proxy",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openrouter/free",
      apiKey: "test-only-token",
    });

    await client.supervise({ left: 1, operator: "+", right: 2 });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(init.credentials).toBe("omit");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer test-only-token",
      "HTTP-Referer": "http://127.0.0.1:4173",
      "X-OpenRouter-Title": "SZYZ Agent Platform",
    });
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: "openrouter/free",
      max_tokens: 256,
      response_format: { type: "json_object" },
    });
  });

  it("把 OpenRouter 限流响应转换为可操作提示", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { message: "Rate limit exceeded" },
    }), { status: 429, headers: { "Retry-After": "12" } })));

    const client = new ProxyLlmClient({
      mode: "proxy",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openrouter/free",
      apiKey: "test-only-token",
    });

    await expect(client.supervise({ left: 1, operator: "+", right: 2 }))
      .rejects.toThrow("约 12 秒后重试");
  });

  it("允许切换到免鉴权的自有兼容模型", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        action: "assign",
        targetAgent: "mul-div",
        reason: "乘法模块属于小乘 S1",
        message: "交给小乘 S1",
      }) } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const client = new ProxyLlmClient({
      mode: "proxy",
      baseUrl: "http://model.internal/v1",
      model: "company/worker-model",
      apiKey: "",
    });
    await client.supervise({ left: 2, operator: "×", right: 3 });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://model.internal/v1/chat/completions");
    expect(init.headers).not.toHaveProperty("Authorization");
    expect(init.headers).not.toHaveProperty("X-OpenRouter-Title");
  });
});
