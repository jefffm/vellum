import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { RequestHandler } from "express";
import { arrangementToEngraveParams } from "../../lib/arrangement-engrave.js";
import { buildAudioPreview } from "../../lib/audio-preview.js";
import { withAuthorityPath } from "../../lib/authority-path-inventory.js";
import { assertAuthorityPathRuntime } from "../../lib/authority-path-runtime.js";
import { continuoArrangementToLilyPond } from "../../lib/continuo-engrave.js";
import { imitativeArrangementToLilyPond } from "../../lib/imitative-engrave.js";
import { compileLilyPond } from "./compile-route.js";
import { engrave } from "./engrave.js";
import { WorkspaceStore } from "./workspace-store.js";
import { persistDeliverable } from "./deliverable-service.js";
import type { Deliverable, NormalizedScore } from "../../lib/music-domain.js";
import type { CompileResult } from "../../types.js";
import { ApiRouteError } from "./create-route.js";
import { createNodeGeneratedArtifactSecurity } from "./generated-artifact-security-node.js";
import { PodmanLilyPondRunner } from "./podman-lilypond-runner.js";
import type { SubprocessRunner } from "./subprocess.js";

const generatedArtifactSecurity = createNodeGeneratedArtifactSecurity();

export const ARRANGEMENT_DELIVERABLE_DISPATCH_AUTHORITY_PATH_ID =
  "authority.compiler.deliverable-projection-dispatch";

const ParamsSchema = Type.Object({
  workspaceId: Type.String({ pattern: "^workspace\\.[a-f0-9-]{16,}$" }),
  arrangementId: Type.String({ pattern: "^arrangement\\.[a-f0-9-]{16,}$" }),
});

// Project the written bar order used by the tab, independent of playback repeats.
function luteForm(score: NormalizedScore) {
  return score.measures.map(({ sectionLabel, sectionEnd, returnAfter }) => ({
    sectionLabel,
    sectionEnd,
    returnAfter,
  }));
}

export function createArrangementPreviewRoute(store = new WorkspaceStore()): RequestHandler {
  return (request, response, next) => {
    try {
      const { workspaceId, arrangementId } = Value.Decode(ParamsSchema, request.params);
      const arrangement = store.getArrangementScore(workspaceId, arrangementId);
      const analysis = store.getAnalysisRecord(workspaceId, arrangement.analysisRecordId);
      const score = store.getNormalizedScore(workspaceId, analysis.normalizedScoreId);
      const preview = buildAudioPreview(arrangement, score);
      const deliverable = persistDeliverable(store, workspaceId, arrangement, {
        kind: "audio_preview",
        mimeType: "application/json",
        extension: "json",
        content: Buffer.from(JSON.stringify(preview)),
      });
      response.json({ ok: true, data: { ...preview, deliverable } });
    } catch (error) {
      next(error);
    }
  };
}

export function createArrangementScoreGetRoute(store = new WorkspaceStore()): RequestHandler {
  return (request, response, next) => {
    try {
      const { workspaceId, arrangementId } = Value.Decode(ParamsSchema, request.params);
      response.json({ ok: true, data: store.getArrangementScore(workspaceId, arrangementId) });
    } catch (error) {
      next(error);
    }
  };
}

export function createArrangementRestoreRoute(store = new WorkspaceStore()): RequestHandler {
  return (request, response, next) => {
    try {
      const { workspaceId, arrangementId } = Value.Decode(ParamsSchema, request.params);
      const workspace = store.get(workspaceId);
      const deliverables = workspace.deliverableIds
        .map((id) => store.getDeliverable(workspaceId, id))
        .filter((item) => item.arrangementScoreId === arrangementId);
      const byKind = new Map(deliverables.map((item) => [item.kind, item]));
      const preview = byKind.get("browser_preview");
      // A reader-only projection has the real source and audio, but no SVG.
      // Resolve the instrument from the saved score before waiving the preview.
      const readerScore =
        !preview && request.query.view === "reader" && byKind.has("lilypond")
          ? store.getArrangementScore(workspaceId, arrangementId)
          : undefined;
      if (
        !byKind.has("lilypond") ||
        !byKind.has("audio_preview") ||
        (!preview && readerScore?.targetConfiguration.instrumentId !== "baroque-lute-13")
      ) {
        throw new ApiRouteError(
          "This Arrangement Score version does not yet have a complete saved projection set",
          409,
          "conflict"
        );
      }
      const text = (kind: Deliverable["kind"]) =>
        store.readDeliverableContent(workspaceId, byKind.get(kind)!.id).toString("utf8");
      const base64 = (kind: Deliverable["kind"]) =>
        byKind.has(kind)
          ? store.readDeliverableContent(workspaceId, byKind.get(kind)!.id).toString("base64")
          : undefined;
      let svg: string | undefined;
      if (preview) {
        try {
          svg = generatedArtifactSecurity.sanitizeNotationSvg(text("browser_preview")).markup;
        } catch {
          throw new ApiRouteError(
            "The saved browser preview predates the active artifact policy and must be regenerated",
            409,
            "conflict"
          );
        }
      }
      const arrangement =
        preview?.notationLayout === "french-letter-tablature"
          ? store.getArrangementScore(workspaceId, arrangementId)
          : readerScore;
      const luteScore =
        arrangement?.targetConfiguration.instrumentId === "baroque-lute-13"
          ? store.getNormalizedScore(
              workspaceId,
              store.getAnalysisRecord(workspaceId, arrangement.analysisRecordId).normalizedScoreId
            )
          : undefined;
      const luteParams =
        arrangement && luteScore ? arrangementToEngraveParams(arrangement, luteScore) : undefined;
      if (luteParams) luteParams.title ||= workspace.title;
      response.json({
        ok: true,
        data: {
          compiled: {
            luteParams,
            luteForm: luteScore && luteForm(luteScore),
            luteHands: luteParams ? engrave(luteParams).fingering : undefined,
            source: text("lilypond"),
            svg,
            artifactPolicyVersion: svg ? generatedArtifactSecurity.policyVersion : undefined,
            pdf: base64("pdf"),
            midi: base64("midi"),
            errors: [],
            deliverables: deliverables.filter((item) => item.kind !== "audio_preview"),
          },
          preview: {
            ...(JSON.parse(text("audio_preview")) as object),
            deliverable: byKind.get("audio_preview")!,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  };
}

export function createArrangementCompileRoute(
  store?: WorkspaceStore,
  runner?: Pick<SubprocessRunner, "run">,
  authorityGuard: typeof withAuthorityPath = withAuthorityPath
): RequestHandler {
  assertAuthorityPathRuntime("authority.compiler.deliverable-projection-dispatch", "production");
  store ??= new WorkspaceStore();
  runner ??= new PodmanLilyPondRunner({ defaultTimeout: 60_000 });
  return async (request, response, next) => {
    try {
      const { workspaceId, arrangementId } = Value.Decode(ParamsSchema, request.params);
      assertAuthorityPathRuntime(
        "authority.compiler.deliverable-projection-dispatch",
        "production"
      );
      await authorityGuard(
        "authority.compiler.deliverable-projection-dispatch",
        "production",
        async () => {
          const arrangement = store.getArrangementScore(workspaceId, arrangementId);
          const analysis = store.getAnalysisRecord(workspaceId, arrangement.analysisRecordId);
          const score = store.getNormalizedScore(workspaceId, analysis.normalizedScoreId);
          const luteParams =
            arrangement.targetConfiguration.instrumentId === "baroque-lute-13"
              ? arrangementToEngraveParams(arrangement, score)
              : undefined;
          if (luteParams) luteParams.title ||= store.get(workspaceId).title;
          const lute = luteParams && engrave(luteParams);
          const source = arrangement.targetConfiguration.notationLayouts.includes("continuo-score")
            ? continuoArrangementToLilyPond(arrangement, score)
            : arrangement.targetConfiguration.instrumentId === "renaissance-lute-6" &&
                arrangement.events.some((event) => event.role === "source_voice")
              ? imitativeArrangementToLilyPond(arrangement, score)
              : (lute ?? engrave(arrangementToEngraveParams(arrangement, score))).source;
          const compiled: CompileResult =
            lute && request.query.view === "reader"
              ? { errors: [] }
              : await compileLilyPond({ source, format: "both" }, runner, 60_000);
          const deliverables = [
            persistDeliverable(store, workspaceId, arrangement, {
              kind: "lilypond",
              mimeType: "text/x-lilypond",
              extension: "ly",
              content: Buffer.from(source),
            }),
            ...(compiled.svg
              ? [
                  persistDeliverable(store, workspaceId, arrangement, {
                    kind: "browser_preview" as const,
                    mimeType: "image/svg+xml",
                    extension: "svg",
                    content: Buffer.from(compiled.svg),
                    artifactPolicyVersion: compiled.artifactPolicyVersion,
                  }),
                ]
              : []),
            ...(compiled.pdf
              ? [
                  persistDeliverable(store, workspaceId, arrangement, {
                    kind: "pdf" as const,
                    mimeType: "application/pdf",
                    extension: "pdf",
                    content: Buffer.from(compiled.pdf, "base64"),
                  }),
                ]
              : []),
            ...(compiled.midi
              ? [
                  persistDeliverable(store, workspaceId, arrangement, {
                    kind: "midi" as const,
                    mimeType: "audio/midi",
                    extension: "midi",
                    content: Buffer.from(compiled.midi, "base64"),
                  }),
                ]
              : []),
          ];
          response.json({
            ok: true,
            data: {
              ...compiled,
              source,
              deliverables,
              luteParams,
              luteForm: luteParams && luteForm(score),
              luteHands: lute?.fingering,
            },
          });
        }
      );
    } catch (error) {
      next(error);
    }
  };
}
