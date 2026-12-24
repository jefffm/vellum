import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { targetConfiguration } from "../../guided-start.js";
import { buildAudioPreview } from "../../lib/audio-preview.js";
import { soundingPitches } from "../../lib/instrument-instance.js";
import { ArrangementService } from "./arrangement-service.js";
import { LineageService } from "./lineage-service.js";
import { SourceImportService } from "./source-import-service.js";
import { WorkspaceStore } from "./workspace-store.js";

it("keeps the principal voice and lute gesture with a paired-to-single course edit", async ({
  onTestFinished,
}) => {
  const rootDirectory = mkdtempSync(path.join(tmpdir(), "vellum-lute-edit-"));
  onTestFinished(() => rmSync(rootDirectory, { recursive: true, force: true }));
  const store = new WorkspaceStore({ rootDirectory });
  const target = targetConfiguration("target.baroque-lute");
  const instance = target.instrumentInstance!;
  const workspace = store.create({
    title: "Course edit",
    brief: { targetConfigurations: [target] },
  });
  const source = store.addSourceArtifact(workspace.id, {
    filename: "bach-chorale-cmaj.xml",
    mimeType: "application/vnd.recordare.musicxml+xml",
    contentBase64: readFileSync("test/fixtures/bach-chorale-cmaj.xml", "base64"),
    provenance: { license: "Public Domain" },
  });
  const { normalizedScore } = await new SourceImportService({ store }).import(
    workspace.id,
    source.id
  );
  const { arrangementScore } = new ArrangementService({ store }).createFaithfulReduction(
    workspace.id,
    {
      normalizedScoreId: normalizedScore.id,
      targetConfigurationId: target.id,
    }
  );
  const event = arrangementScore.events[1]!;
  const principal = event.voiceConstituents!.find((voice) => voice.role === "principal_voice")!;
  expect(principal.position).toMatchObject({ course: 2, fret: 3, pitch: "F4" });
  const open = { course: 1, fret: 0, pitch: "F4", quality: "open" as const };
  const positions = event.positions.map((p) => (p.course === 2 ? open : p));
  const pitches = positions.flatMap((p) => soundingPitches(instance, p.course, p.fret));
  const edits = [
    { eventId: event.id, patch: { positions } },
    { eventId: event.id, patch: { pitches } },
  ];
  const lineage = new LineageService({ store });
  const validation = lineage.validateArrangementEvents(workspace.id, arrangementScore.id, edits);
  expect(validation.valid).toBe(true);
  const { arrangementScore: saved } = lineage.editArrangementEvents(
    workspace.id,
    arrangementScore.id,
    edits
  );
  const restored = store.getArrangementScore(workspace.id, saved.id);
  const edited = restored.events[1]!;
  expect(edited).toEqual(validation.previewEvents[1]);
  expect(edited.voiceConstituents).toContainEqual({ ...principal, position: open });
  expect(edited.baroqueLuteGesture?.rightHandAssignments.map((p) => p.course)).toEqual(
    positions.map((p) => p.course).sort((a, b) => a - b)
  );
  expect(edited.baroqueLuteGesture?.notationIdentities).toContainEqual({
    course: 1,
    identity: instance.courses[0]!.notationIdentity,
  });
  const playback = buildAudioPreview(restored, normalizedScore);
  expect(
    playback.events.filter((e) => e.arrangementEventId === event.id && e.part === "principal-voice")
  ).toMatchObject([
    { constituentStringId: "string.c1.s1", sourceEventIds: [principal.sourceEventId] },
  ]);
  expect(store.getArrangementScore(workspace.id, arrangementScore.id).events[1]).toEqual(event);
});
