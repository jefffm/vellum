import express from "express";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { targetConfiguration, type GuidedDeliverable } from "../../guided-start.js";
import { GENERATED_ARTIFACT_POLICY_VERSION } from "../../lib/generated-artifact-security.js";
import type { Deliverable } from "../../lib/music-domain.js";
import { WorkspaceStore } from "./workspace-store.js";
import { ArrangementService } from "./arrangement-service.js";
import { SourceImportService } from "./source-import-service.js";
import { SubprocessError, type SubprocessRunner } from "./subprocess.js";
import {
  createArrangementCompileRoute,
  createArrangementPreviewRoute,
  createArrangementRestoreRoute,
} from "./arrangement-deliverable-route.js";

describe("saved arrangement artifact security", () => {
  const servers: Server[] = [];

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
          })
      )
    );
  });

  it("prepares and restores local tab without a compiler only for the 13-course reader", async ({
    onTestFinished,
  }) => {
    const rootDirectory = mkdtempSync(path.join(tmpdir(), "vellum-lute-reader-"));
    onTestFinished(() => rmSync(rootDirectory, { recursive: true, force: true }));
    const store = new WorkspaceStore({ rootDirectory });
    const lute = targetConfiguration("target.baroque-lute");
    const guitar = targetConfiguration("target.classical-guitar");
    const workspace = store.create({
      title: "Reader",
      brief: { targetConfigurations: [lute, guitar] },
    });
    const marked = readFileSync("test/fixtures/bach-chorale-cmaj.xml", "utf8")
      .replace(
        "<note>",
        "<direction><direction-type><words>dolce</words></direction-type></direction><note>"
      )
      .replace(
        "</measure>",
        '<barline location="right"><bar-style>light-light</bar-style></barline></measure>'
      )
      .replace(
        '<measure number="2">',
        "$&<direction><direction-type><words>Chorus</words></direction-type></direction>"
      )
      .replace(
        '<measure number="3">',
        "$&<direction><direction-type><rehearsal>B</rehearsal></direction-type></direction>"
      );
    const source = store.addSourceArtifact(workspace.id, {
      filename: "bach-chorale-cmaj.xml",
      mimeType: "application/vnd.recordare.musicxml+xml",
      contentBase64: Buffer.from(marked).toString("base64"),
      provenance: { license: "Public Domain" },
    });
    const { normalizedScore } = await new SourceImportService({ store }).import(
      workspace.id,
      source.id
    );
    const arrange = (targetConfigurationId: string) =>
      new ArrangementService({ store }).createFaithfulReduction(workspace.id, {
        normalizedScoreId: normalizedScore.id,
        targetConfigurationId,
      }).arrangementScore;
    const run = vi.fn(async () => {
      throw new SubprocessError("Sandbox unavailable");
    });
    const server = await listen(store, { run });
    servers.push(server);
    const base = `${serverUrl(server)}/api/workspaces/${workspace.id}/arrangements`;
    const saved = arrange(lute.id);
    const url = `${base}/${saved.id}`;
    const post = (endpoint: string) => fetch(endpoint, { method: "POST" });
    const response = await post(`${url}/compile?view=reader`);
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as {
      data: GuidedDeliverable["compiled"] & { source: string; deliverables: Deliverable[] };
    };
    expect(data.errors).toEqual([]);
    expect(data.luteParams?.instrument_instance_digest).toBe(
      lute.instrumentInstance!.contentDigest
    );
    expect(data.luteHands).toHaveLength(saved.events.length);
    expect(data.luteForm).toHaveLength(normalizedScore.measures.length);
    expect(data.luteForm?.slice(0, 3)).toEqual([
      { sectionEnd: true },
      { sectionLabel: "Chorus" },
      { sectionLabel: "B" },
    ]);
    expect(data.deliverables.map((item) => item.kind)).toEqual(["lilypond"]);
    expect(data.source).toContain('\\include "instruments/baroque-lute-13.ily"');
    expect(
      store.readDeliverableContent(workspace.id, data.deliverables[0]!.id).toString("utf8")
    ).toBe(data.source);
    expect(data.svg).toBeUndefined();
    expect(data.pdf).toBeUndefined();
    expect(data.midi).toBeUndefined();
    expect((await fetch(`${url}/restore?view=reader`)).status).toBe(409);
    const audio = await (await fetch(`${url}/audio-preview`)).json();
    expect((await fetch(`${url}/restore`)).status).toBe(409);
    const restored = await (await fetch(`${url}/restore?view=reader`)).json();
    expect(restored.data.compiled).toEqual(data);
    expect(restored.data.preview).toEqual(audio.data);
    expect(run).not.toHaveBeenCalled();

    await post(`${url}/compile`);
    expect(run).toHaveBeenCalled();
    run.mockClear();
    const other = `${base}/${arrange(guitar.id).id}`;
    await post(`${other}/compile?view=reader`);
    expect(run).toHaveBeenCalled();
    await fetch(`${other}/audio-preview`);
    expect((await fetch(`${other}/restore?view=reader`)).status).toBe(409);
  });

  it("re-sanitizes a legacy persisted SVG before returning it to the workbench", async () => {
    const hostileSvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)"><script>alert(2)</script><a xlink:href="textedit:///private/tmp/source.ly"><g data-arrangement-event-id="event.1" data-measure-id="measure.1"><text>Playable note</text></g></a></svg>`;
    const { store, workspaceId, arrangementId } = fakeProjectionStore(hostileSvg);
    const server = await listen(store);
    servers.push(server);

    const response = await fetch(
      `${serverUrl(server)}/api/workspaces/${workspaceId}/arrangements/${arrangementId}/restore`
    );
    const body = (await response.json()) as {
      ok: boolean;
      data: { compiled: { svg: string; artifactPolicyVersion: string } };
    };

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data.compiled.artifactPolicyVersion).toBe(GENERATED_ARTIFACT_POLICY_VERSION);
    expect(body.data.compiled.svg).toContain("Playable note");
    expect(body.data.compiled.svg).toContain('data-arrangement-event-id="event.1"');
    expect(body.data.compiled.svg).not.toMatch(/<script|<a\b|onload|href=|textedit:/i);
  });

  it.each(["", "?view=reader"])("rejects an invalid saved SVG on restore%s", async (query) => {
    const { store, workspaceId, arrangementId } = fakeProjectionStore("<svg><g></svg>");
    const server = await listen(store);
    servers.push(server);

    const response = await fetch(
      `${serverUrl(server)}/api/workspaces/${workspaceId}/arrangements/${arrangementId}/restore${query}`
    );
    const body = (await response.json()) as { error: string; code?: string };

    expect(response.status).toBe(409);
    expect(body.code).toBe("conflict");
    expect(body.error).toContain("must be regenerated");
  });
});

function fakeProjectionStore(svg: string): {
  store: WorkspaceStore;
  workspaceId: string;
  arrangementId: string;
} {
  const workspaceId = "workspace.1234567890abcdef";
  const arrangementId = "arrangement.1234567890abcdef";
  const deliverables = [
    deliverable("lilypond", "text/x-lilypond"),
    deliverable("browser_preview", "image/svg+xml"),
    deliverable("audio_preview", "application/json"),
  ];
  const content = new Map<string, Buffer>([
    [deliverables[0]!.id, Buffer.from("{ c'4 }")],
    [deliverables[1]!.id, Buffer.from(svg)],
    [
      deliverables[2]!.id,
      Buffer.from(
        JSON.stringify({
          durationSeconds: 0,
          parts: [],
          events: [],
          performedForm: { measureOccurrences: [], repeatPolicy: "notated" },
        })
      ),
    ],
  ]);
  const byId = new Map(deliverables.map((item) => [item.id, item]));
  return {
    workspaceId,
    arrangementId,
    store: {
      get: () => ({ deliverableIds: deliverables.map((item) => item.id) }),
      getDeliverable: (_workspaceId: string, id: string) => byId.get(id)!,
      readDeliverableContent: (_workspaceId: string, id: string) => content.get(id)!,
    } as unknown as WorkspaceStore,
  };
}

function deliverable(kind: Deliverable["kind"], mimeType: string): Deliverable {
  return {
    id: `deliverable.${kind.replaceAll("_", "")}1234567890abcdef`,
    arrangementScoreId: "arrangement.1234567890abcdef",
    arrangementScoreVersion: 1,
    notationLayout: "tab-and-staff",
    kind,
    mimeType,
    sha256: "a".repeat(64),
    byteLength: 1,
    storedPath: `records/${kind}`,
    createdAt: "2026-07-11T00:00:00.000Z",
  };
}

async function listen(
  store: WorkspaceStore,
  runner?: Pick<SubprocessRunner, "run">
): Promise<Server> {
  const app = express();
  if (runner) {
    const base = "/api/workspaces/:workspaceId/arrangements/:arrangementId";
    app.post(`${base}/compile`, createArrangementCompileRoute(store, runner));
    app.get(`${base}/audio-preview`, createArrangementPreviewRoute(store));
  }
  app.get(
    "/api/workspaces/:workspaceId/arrangements/:arrangementId/restore",
    createArrangementRestoreRoute(store)
  );
  app.use(
    (
      error: { status?: number; code?: string; message?: string },
      _request: express.Request,
      response: express.Response,
      _next: express.NextFunction
    ) => {
      response.status(error.status ?? 500).json({
        error: error.message ?? "Internal server error",
        code: error.code,
      });
    }
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

function serverUrl(server: Server): string {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server not listening");
  return `http://127.0.0.1:${address.port}`;
}
