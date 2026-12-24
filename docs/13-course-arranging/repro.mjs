// Run this probe from Vellum's project root. No credentials or music are used.
import { createAssistantMessageEventStream } from "@mariozechner/pi-ai";
import { JSDOM } from "jsdom";
import { createServer } from "vite";

globalThis.DOMMatrix = class {};
const vite = await createServer({
  configFile: false,
  appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  logLevel: "error",
});

try {
  const { createAgent, installCompileArtifactPreview } = await vite.ssrLoadModule("/src/main.ts");
  const agent = createAgent();
  globalThis.document = new JSDOM('<div id="artifacts-panel"></div>').window.document;

  // Script one assistant batch with two compile requests, then end the turn.
  let started = false;
  agent.streamFn = () => {
    const stream = createAssistantMessageEventStream();
    const content = started
      ? [{ type: "text", text: "done" }]
      : ["A", "B"].map((id) => ({
          type: "toolCall",
          name: "compile",
          id,
          arguments: { source: id },
        }));
    const reason = started ? "stop" : "toolUse";
    stream.push({
      type: "done",
      reason,
      message: { role: "assistant", content, stopReason: reason, timestamp: Date.now() },
    });
    started = true;
    return stream;
  };

  // Complete B before A, independent of clock speed.
  let releaseA;
  const waitB = new Promise((resolve) => {
    releaseA = resolve;
  });
  globalThis.fetch = async (url, opts) => {
    if (url !== "/api/compile") throw new Error("Unexpected network request");
    const { source } = JSON.parse(opts.body);
    if (source === "A") await waitB;
    return Response.json({
      ok: true,
      data: {
        errors: [],
        svg: '<svg xmlns="http://www.w3.org/2000/svg" ><text>' + source + "</text></svg>",
      },
    });
  };

  installCompileArtifactPreview(agent);
  const trace = [{ state: { shown: "none" } }];
  agent.subscribe((event) => {
    const shown = document.querySelector(".artifact-preview-content svg")?.textContent ?? "none";
    if (event.type === "tool_execution_start")
      trace.push({ action: "Start" + event.toolCallId, state: { shown } });
    if (event.type === "tool_execution_end") {
      trace.push({ action: "Finish", params: [event.toolCallId], state: { shown } });
      if (event.toolCallId === "B") releaseA();
    }
  });
  await agent.prompt("preview probe");
  if (agent.state.errorMessage) throw new Error(agent.state.errorMessage);
  const transcript = agent.state.messages
    .filter((m) => m.role === "toolResult")
    .map((m) => m.toolCallId);
  console.error("Transcript order", transcript);
  for (const observation of trace) console.log(JSON.stringify(observation));
} finally {
  await vite.close();
}
