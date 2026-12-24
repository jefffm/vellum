import { afterEach, describe, expect, it, vi } from "vitest";
import { createAssistantMessageEventStream, type AssistantMessage } from "@mariozechner/pi-ai";

afterEach(() => vi.unstubAllGlobals());

describe("score handoff in the agent loop", () => {
  it("keeps attachment bytes out of Owner intent while resolving local score and engraving references", async () => {
    vi.stubGlobal("DOMMatrix", class DOMMatrix {});
    const { createAgent } = await import("./main.js");
    const agent = createAgent();
    const source = '<score-partwise version="4.0"/>';
    const engraved = "% generated output for verification";
    const filename = "Original.musicxml";
    const actions = [
      { name: "analyze", arguments: { source: "attachment:" + filename } },
      {
        name: "engrave",
        arguments: {
          instrument: "baroque-lute-13",
          template: "french-tab",
          bars: [{ events: [{ type: "rest", duration: "1" }] }],
        },
      },
      { name: "compile", arguments: { source: "engrave:call-1" } },
    ];
    const seen: unknown[] = [];
    let index = 0;
    agent.streamFn = (model, context) => {
      seen.push(context.messages.at(-1)?.content);
      const stream = createAssistantMessageEventStream();
      const action = actions[index];
      const reason = action ? "toolUse" : "stop";
      const message = {
        role: "assistant",
        content: action
          ? [{ type: "toolCall", id: "call-" + index++, ...action }]
          : [{ type: "text", text: "done" }],
        api: model.api,
        provider: model.provider,
        model: model.id,
        timestamp: Date.now(),
        stopReason: reason,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      } as AssistantMessage;
      stream.push({ type: "done", reason, message });
      return stream;
    };
    const requests = new Map();
    vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
      requests.set(url, JSON.parse(String(opts.body)));
      const data =
        url === "/api/analyze"
          ? {
              key: "unknown",
              timeSignature: "4/4",
              voices: [],
              chords: [],
              events: [
                {
                  type: "rest",
                  part: "Test",
                  partIndex: 0,
                  voice: "1",
                  bar: 1,
                  onset: 0,
                  duration: 4,
                },
              ],
            }
          : url === "/api/engrave"
            ? { source: engraved, warnings: [] }
            : { errors: [], svg: "<svg/>" };
      return Response.json({ ok: true, data });
    });
    await agent.prompt({
      role: "user-with-attachments",
      timestamp: Date.now(),
      content: "Read this score",
      attachments: [
        {
          type: "document",
          fileName: filename,
          mimeType: "text/plain",
          id: "score",
          content: btoa(source),
          extractedText: source,
          size: source.length,
        },
      ],
    });
    expect(seen[0]).toBe("Read this score");
    expect(requests.get("/api/analyze")).toEqual({ source });
    expect(seen[1]).toMatchObject([{ text: expect.stringContaining("duration 4, rest") }]);
    expect(seen[2]).toMatchObject([{ text: expect.stringContaining("engrave:call-1") }]);
    expect(requests.get("/api/compile").source).toBe(engraved);
    const secondAgent = createAgent();
    const compile = secondAgent.state.tools.find((t) => t.name === "compile")!;
    expect(() => compile.prepareArguments!({ source: "engrave:call-1" })).toThrow(/unavailable/);
  });
});
