import { JSDOM } from "jsdom";
import { type AgentEvent } from "@mariozechner/pi-agent-core";
import type { AssistantMessage } from "@mariozechner/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const lute = {
  instrument: "baroque-lute-13",
  template: "french-tab",
  bars: [{ events: [{ type: "rest", duration: "1" }] }],
};

const messages: AssistantMessage[] = [
  {
    role: "assistant",
    api: "openai-completions",
    provider: "openai",
    model: "test",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "toolUse",
    timestamp: Date.now(),
    content: [
      { type: "toolCall", id: "lute", name: "engrave", arguments: lute },
      {
        type: "toolCall",
        id: "guitar",
        name: "engrave",
        arguments: { ...lute, instrument: "baroque-guitar-5" },
      },
      {
        type: "toolCall",
        id: "marked",
        name: "engrave",
        arguments: { ...lute, fingering: "editorial", title: "Marked" },
      },
    ],
  },
];

const svg = (id: string) => `<svg xmlns="http://www.w3.org/2000/svg" ><text>${id}</text></svg>`;

async function setupPreview() {
  vi.stubGlobal("DOMMatrix", class DOMMatrix {});
  const { installCompileArtifactPreview, installActivityIndicator, createAgent } =
    await import("./main.js");
  const dom = new JSDOM('<div id="artifacts-panel"></div>');
  const doc = dom.window.document;
  vi.stubGlobal("document", doc);
  const agent = createAgent();
  vi.spyOn(agent, "state", "get").mockReturnValue({ ...agent.state, messages, isStreaming: true });
  const listeners = vi.spyOn(agent, "subscribe");
  installActivityIndicator(agent);
  installCompileArtifactPreview(agent);
  const emit = (event: AgentEvent) => {
    for (const [listener] of listeners.mock.calls)
      void listener(event, new AbortController().signal);
  };
  const select = () => doc.querySelector<HTMLSelectElement>("[data-fingering-mode]")!;
  const choose = async (value: string) => {
    const picker = select();
    picker.value = value;
    picker.dispatchEvent(new dom.window.Event("change"));
    await new Promise((resolve) => setImmediate(resolve));
  };
  const start = (toolCallId: string, source?: string) =>
    emit({ type: "tool_execution_start", toolName: "compile", toolCallId, args: { source } });
  const finish = (toolCallId: string, details: unknown, isError = false) =>
    emit({
      type: "tool_execution_end",
      toolName: "compile",
      toolCallId,
      result: { details },
      isError,
    });
  const success = (id: string) => finish(id, { errors: [], svg: svg(id) });
  return {
    start,
    finish,
    success,
    select,
    choose,
    content: () => doc.querySelector<HTMLElement>(".artifact-preview-content")!,
    shown: () => doc.querySelector(".artifact-preview-content svg")?.textContent,
    activity: () => doc.querySelector(".agent-activity-label")?.textContent,
    meta: () => doc.querySelector(".artifact-preview-meta")?.textContent,
    status: () => doc.querySelector("[data-fingering-status]")?.textContent,
    header: () => doc.querySelector(".artifact-preview-header")?.textContent,
  };
}

describe("compile preview", () => {
  it("switches only the referenced 13-course engraving and keeps the score on failure", async () => {
    const { start, success, shown, header, select, choose, content, status } = await setupPreview();
    const post = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ source: "% marked", warnings: [] }))
      .mockResolvedValueOnce(Response.json({ errors: [], svg: svg("study") }))
      .mockResolvedValueOnce(Response.json({ source: "% invalid", warnings: [] }))
      .mockResolvedValueOnce(Response.json({ errors: [{ message: "syntax error" }] }));
    vi.stubGlobal("fetch", post);
    for (const source of ["% raw", "engrave:guitar", "engrave:missing"]) {
      start(source, source);
      success(source);
    }
    expect(select()).toBeNull();
    start("score", "engrave:lute");
    success("score");
    expect(select().value).toBe("clean");
    expect(header()).toContain("c3 1→2");
    expect(post).not.toHaveBeenCalled();
    content().style.width = "125%";
    await choose("study");
    expect(post.mock.calls.map(([url, init]) => [url, init.method, JSON.parse(init.body)])).toEqual(
      [
        ["/api/engrave", "POST", { ...lute, fingering: "study" }],
        ["/api/compile", "POST", { source: "% marked", format: "svg" }],
      ]
    );
    expect(shown()).toBe("study");
    expect(content().style.width).toBe("125%");
    await choose("editorial");
    expect(shown()).toBe("study");
    expect(select().value).toBe("study");
    expect(status()).toContain("Showing Study");
  });

  it("ignores a late preview even when its server ignores cancellation", async () => {
    const { start, success, choose, select, shown } = await setupPreview();
    let release!: (response: Response) => void;
    let started!: () => void;
    const compiling = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ source: "% slow", warnings: [] }))
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              release = resolve;
              started();
            })
        )
        .mockResolvedValueOnce(Response.json({ source: "% latest", warnings: [] }))
        .mockResolvedValueOnce(Response.json({ errors: [], svg: svg("latest") }))
    );
    start("score", "engrave:marked");
    success("score");
    expect(select().value).toBe("editorial");
    const pending = choose("study");
    await compiling;
    await choose("clean");
    release(Response.json({ errors: [], svg: svg("late") }));
    await pending;
    expect(shown()).toBe("latest");
    expect(select().value).toBe("clean");
  });

  it("gives agent compiles priority and re-enables the previous selector after a failure", async () => {
    const { start, success, finish, choose, select, shown } = await setupPreview();
    let release!: (response: Response) => void;
    const post = vi.fn().mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      })
    );
    vi.stubGlobal("fetch", post);
    start("score", "engrave:lute");
    success("score");
    const pending = choose("study");
    start("revised");
    expect(select().disabled).toBe(true);
    finish("revised", undefined, true);
    expect(select().disabled).toBe(false);
    expect(select().value).toBe("clean");
    start("retry");
    success("retry");
    release(Response.json({ source: "% stale", warnings: [] }));
    await pending;
    expect(post).toHaveBeenCalledTimes(1);
    expect(shown()).toBe("retry");
  });

  it("keeps the latest request visible and shows activity while an earlier compile is running", async () => {
    const { start, success, shown, activity } = await setupPreview();
    start("A");
    start("B");
    success("B");
    expect(activity()).toBe("Running compile…");
    expect(shown()).toBe("B");
    success("A");
    expect(shown()).toBe("B");
    expect(activity()).toBe("Continuing…");
  });

  it("ignores a superseded result even if the active call is still running", async () => {
    const { start, success, shown } = await setupPreview();
    start("A");
    start("B");
    success("A");
    expect(shown()).toBeUndefined();
    success("B");
    expect(shown()).toBe("B");
  });

  it.each([
    { kind: "notation error", details: { errors: [{ message: "syntax error" }] }, isError: false },
    { kind: "tool failure", details: undefined, isError: true },
    { kind: "missing artifact", details: { errors: [] }, isError: false },
  ])(
    "labels the previous preview after a $kind and clears the warning on success",
    async ({ details, isError }) => {
      const { start, finish, success, shown, meta } = await setupPreview();
      start("original");
      success("original");
      start("A");
      start("B");
      finish("B", details, isError);
      success("A");
      expect(shown()).toBe("original");
      expect(meta()).toContain("previous version");
      start("retry");
      success("retry");
      expect(shown()).toBe("retry");
      expect(meta()).not.toContain("previous version");
    }
  );
});
