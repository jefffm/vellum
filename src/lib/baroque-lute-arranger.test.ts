import { describe, expect, it } from "vitest";
import { engrave } from "../server/lib/engrave.js";
import { arrangementToEngraveParams } from "./arrangement-engrave.js";
import { buildAudioPreview } from "./audio-preview.js";
import {
  arrangeFaithfulPluckedString,
  styleBriseAuthorization,
} from "./baroque-guitar-arranger.js";
import { loadBrowserProfile } from "./browser-profiles.js";
import { createBaroqueLuteInstance } from "./instrument-instance.js";
import { InstrumentModel } from "./instrument-model.js";
import { analyzeMusicologicalScore } from "./musicological-analysis.js";
import { buildNarrowPlanningRecords } from "./narrow-intelligence.js";
import { parseExplicitVoiceLilypond } from "./restricted-lilypond.js";

describe("faithful 13-course baroque-lute arrangement search", () => {
  it("holds each bass attack on one course and fret as the melody moves", () => {
    // J. H. Hopkins, Three Kings of Orient (1863), p. 13, chorus ending and first two interlude
    // bars, down a fourth as in the full-score lute reduction.
    const excerpt = String.raw`
      Soprano = { \time 3/8 \key b \minor d'4. | fis'4 e'8 | d'8 e'8 fis'8 }
      Bass = { d,4. | d4. | d4. }
    `;
    const parsed = parseExplicitVoiceLilypond(excerpt, ["Soprano", "Bass"]);
    const createdAt = "2026-07-12T12:00:00.000Z";
    const score = {
      ...parsed,
      id: "score.hopkins",
      scoreTranscriptionId: "transcription.hopkins",
      version: 1,
      createdAt,
    };
    const analysis = analyzeMusicologicalScore(score, { id: "analysis.hopkins", createdAt });
    const instance = createBaroqueLuteInstance("d_minor", { stoppedCourseCount: 11 });
    const model = InstrumentModel.fromProfile(loadBrowserProfile("baroque-lute-13"), instance);
    const target = {
      id: "target.baroque-lute",
      instrumentId: "baroque-lute-13",
      role: "solo" as const,
      instrumentInstance: instance,
      notationLayouts: ["french-letter-tablature"],
      deliverables: ["pdf"],
    };
    const { arrangementPlan } = buildNarrowPlanningRecords({
      createId: () => "hopkins",
      createdAt,
      workspaceRevision: 1,
      arrangementBriefDigest: "hopkins",
      arrangementBrief: { targetConfigurations: [target] },
      source: {
        id: "source.hopkins",
        kind: "lilypond",
        filename: "hopkins.ly",
        mimeType: "text/x-lilypond",
        sha256: "0".repeat(64),
        byteLength: excerpt.length,
        storedPath: "hopkins.ly",
        provenance: { license: "Public domain" },
        createdAt,
      },
      transcription: {
        ...parsed,
        id: score.scoreTranscriptionId,
        sourceArtifactId: "source.hopkins",
        version: 1,
        status: "reviewed",
        uncertainties: [],
        createdAt,
      },
      normalizedScoreId: score.id,
      normalizedScoreVersion: score.version,
      analysis,
      target,
      preservationPolicy: "faithful_reduction",
    });
    const { candidates, selected } = arrangeFaithfulPluckedString(score, analysis, model, {
      arrangementId: "arrangement.hopkins",
      createdAt,
      targetConfiguration: target,
      arrangementPlan,
    });
    const params = arrangementToEngraveParams(selected, score);
    expect(params.key).toEqual({ tonic: "b", mode: "minor" });
    expect(
      arrangementToEngraveParams(
        {
          ...selected,
          transpositionPlan: { ...selected.transpositionPlan, targetKey: "Bb minor" },
        },
        score
      ).key?.tonic
    ).toBe("bes");
    const hands = engrave(params).fingering!;
    // The chorus cadence needs its low D, even though D3 and D4 are open too.
    expect(hands[0]!.notes.map((n) => n.pitch)).toEqual(["D4", "D2"]);
    expect(hands.map((frame) => frame.notes.filter((note) => note.held).length)).toEqual([
      0, 0, 1, 0, 1, 1,
    ]);
    expect(hands.flatMap((frame) => frame.notes).filter((note) => note.held && note.right)).toEqual(
      []
    );

    // Each bar has a new dotted-quarter attack, even on the same pitch.
    const preview = buildAudioPreview(selected, score, 60);
    for (const event of selected.events) {
      const attack = selected.events.find((frame) => frame.measureId === event.measureId)!;
      const bass = attack.voiceConstituents!.find((v) => v.role === "source_voice")!;
      const course = instance.courses.find((c) => c.course === bass.position.course)!;
      const plucks = preview.events.filter(
        (e) =>
          e.arrangementEventId === event.id &&
          course.strings.some((s) => s.id === e.constituentStringId)
      );
      expect(plucks.map((e) => e.durationSeconds)).toEqual(
        event === attack ? course.strings.map(() => 1.5) : []
      );
    }
    for (const { events } of candidates) {
      for (const bass of parsed.events.filter((event) => event.partId === "part.bass")) {
        const slices = events.filter((event) => event.measureId === bass.measureId);
        const attacks = slices.flatMap(
          (event) =>
            event.voiceConstituents?.filter((voice) => voice.sourceEventId === bass.id) ?? []
        );
        expect(attacks).toHaveLength(1);
        const { course, fret } = attacks[0]!.position;
        for (const slice of slices) {
          expect(slice.positions[slice.sourceEventIds.indexOf(bass.id)]).toMatchObject({
            course,
            fret,
          });
        }
      }
    }
  });

  it("requires both a Plan Decision and historical-profile claim before style brise applies", () => {
    const base = buildMinimalAuthorizationFixture();
    expect(styleBriseAuthorization(undefined, base.analysis).status).toBe("not_applied");
    expect(styleBriseAuthorization(base.plan, { ...base.analysis, claims: [] }).status).toBe(
      "not_applied"
    );
    expect(
      styleBriseAuthorization(
        {
          ...base.plan,
          decisions: base.plan.decisions.map((decision) => ({
            ...decision,
            scope: { ...decision.scope, eventIds: ["event.unrelated"] },
          })),
        },
        base.analysis
      ).status
    ).toBe("not_applied");
    expect(styleBriseAuthorization(base.plan, base.analysis)).toMatchObject({
      status: "applied",
      planDecisionIds: ["decision.style-brise"],
      historicalClaimIds: ["claim.style-brise"],
    });
  });
});

function buildMinimalAuthorizationFixture() {
  const analysis = {
    id: "analysis.style-brise",
    normalizedScoreId: "score.style-brise",
    texture: "melody-with-accompaniment",
    claims: [
      {
        id: "claim.style-brise",
        kind: "historical_style_brise_applicability",
        subjectIds: ["score.style-brise"],
        statement: "Style brise is historically supported for this passage.",
        basis: "inference" as const,
        confidence: 0.8,
        scope: { measureIds: [], eventIds: ["event.1"] },
        evidence: [
          {
            kind: "historical_profile" as const,
            sourceIds: ["profile.baroque-lute-13"],
            explanation: "Reviewed historical profile.",
          },
        ],
      },
    ],
    preservationTargets: [
      {
        id: "target.principal",
        kind: "principal_voice" as const,
        partId: "part.soprano",
        eventIds: ["event.1"],
        rationale: "Protected.",
      },
    ],
    createdAt: "2026-07-12T12:00:00.000Z",
  };
  const plan = {
    id: "plan.style-brise",
    decisions: [
      {
        id: "decision.style-brise",
        dimension: "style_brise",
        selectedValue: "style_brise",
        scope: {
          kind: "whole_score",
          sectionIds: [],
          passageIds: [],
          measureIds: [],
          eventIds: ["event.1"],
        },
      },
    ],
  };
  return { analysis, plan } as unknown as {
    analysis: Parameters<typeof styleBriseAuthorization>[1];
    plan: NonNullable<Parameters<typeof styleBriseAuthorization>[0]>;
  };
}
