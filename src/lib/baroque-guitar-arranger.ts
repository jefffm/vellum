import { BAROQUE_LUTE_MAX_STOPPED_REACH_MM, InstrumentModel } from "./instrument-model.js";
import { assertAuthorityPathRuntime } from "./authority-path-runtime.js";
import type {
  AnalysisRecord,
  ArrangementCandidate,
  ArrangementEvent,
  ArrangementPlan,
  ArrangementPosition,
  ArrangementScore,
  NormalizedScore,
  PerformanceBrief,
  PreservationAudit,
  Rational,
  ScoreEvent,
  TargetConfiguration,
} from "./music-domain.js";
import { addRational, compareRational } from "./music-domain.js";
import { midiToNote, noteToMidi, transposeNote } from "./pitch.js";
import { buildCompleteTransformationReport } from "./transformation-report.js";
import { applyPreservationPolicy, type PreservationPolicy } from "./preservation-policy.js";
import {
  BASELINE_PUNTEADO_POLICY,
  type BaroqueGuitarPunteadoPolicy,
} from "./local-idiom-knowledge.js";

type ArrangementOptions = {
  arrangementId: string;
  createdAt: string;
  targetConfiguration: TargetConfiguration;
  preservationPolicy?: PreservationPolicy;
  arrangementPlan?: ArrangementPlan;
  performanceBrief?: PerformanceBrief;
  phraseSearch?: {
    frontierWidth: number;
    maximumExpandedStates: number;
  };
  baroqueGuitarPunteadoPolicy?: BaroqueGuitarPunteadoPolicy;
};

export type ArrangementSearchResult = {
  candidates: ArrangementCandidate[];
  selected: ArrangementScore;
};

type VoicingChoice = {
  pitches: string[];
  positions: ArrangementPosition[];
  sourceEventIds: string[];
  sourcePitchClassCoverage: number;
  averageFret: number;
  openStringCount: number;
};

type PhraseSearchEvidence = NonNullable<ArrangementCandidate["phraseSearchEvidence"]>;
type BaroqueGuitarGesture = NonNullable<ArrangementEvent["baroqueGuitarGesture"]>;
type BaroqueLuteGesture = NonNullable<ArrangementEvent["baroqueLuteGesture"]>;
type ClassicalGuitarGesture = NonNullable<ArrangementEvent["classicalGuitarGesture"]>;

export const SANZ_G_MAJOR_ALFABETO = {
  symbol: "A",
  chordName: "G major",
  shapeFrets: [3, 0, 0, 0, 2] as const,
  historicalClaimId: "historical-claim.sanz-alfabeto",
  citationLocator:
    "Gaspar Sanz, Instruccion de musica sobre la guitarra espanola (1697), Rule 4 and first labyrinth/alfabeto plate (facsimile PDF pp. 13 and 24)",
};

type PhraseState = {
  events: ArrangementEvent[];
  positions: ArrangementPosition[];
  principalPosition?: ArrangementPosition;
  handPosition?: number;
  occupiedFingers: Array<{ finger: number; fret: number; course: number }>;
  barreFrets: number[];
  heldNotes: string[];
  occupiedCourses: number[];
  technique: string;
  transitions: PhraseSearchEvidence["transitions"];
  bassStops: number;
  registerDisplacement: number;
  cost: number;
};

export class PhraseSearchExhaustedError extends Error {
  constructor(
    message: string,
    readonly expandedStates: number,
    readonly maximumExpandedStates: number
  ) {
    super(message);
    this.name = "PhraseSearchExhaustedError";
  }
}

export function isViolentCrossNeckJump(
  from: Pick<ArrangementPosition, "course" | "fret">,
  to: Pick<ArrangementPosition, "course" | "fret">
): boolean {
  return Math.abs(from.fret - to.fret) >= 5 && Math.abs(from.course - to.course) >= 3;
}

export function arrangeFaithfulPluckedString(
  score: NormalizedScore,
  analysis: AnalysisRecord,
  model: InstrumentModel,
  options: ArrangementOptions
): ArrangementSearchResult {
  assertAuthorityPathRuntime("authority.ranker.plucked-string-arrangement", "production");
  if (
    options.targetConfiguration.instrumentId !== "baroque-guitar-5" &&
    options.targetConfiguration.instrumentId !== "baroque-lute-13" &&
    options.targetConfiguration.instrumentId !== "classical-guitar-6" &&
    options.targetConfiguration.instrumentId !== "renaissance-lute-6"
  ) {
    throw new Error(
      `Faithful plucked-string arranger does not support ${options.targetConfiguration.instrumentId}`
    );
  }
  const target = analysis.preservationTargets.find(
    (candidate) => candidate.kind === "principal_voice"
  );
  if (!target?.partId)
    throw new Error("Faithful plucked-string arrangement requires a Principal Voice target");
  const principalEvents = score.events.filter(
    (
      event
    ): event is Extract<ScoreEvent, { type: "note" }> | Extract<ScoreEvent, { type: "rest" }> =>
      event.partId === target.partId && event.type !== "figured_bass"
  );
  const strategies = ["source-coverage", "economical-fingering"] as const;
  const policy = options.preservationPolicy ?? "faithful_reduction";
  const transpositionAttempts = enumerateTranspositionPlans(
    score,
    principalEvents,
    model,
    options.targetConfiguration.instrumentId
  )
    .slice(0, 2)
    .map((plan) => {
      try {
        const candidates: ArrangementCandidate[] = strategies.slice(0, 1).map((strategy) => {
          const built: {
            events: ArrangementEvent[];
            phraseSearchEvidence?: PhraseSearchEvidence;
          } = {
            events: buildCandidateEvents(score, principalEvents, model, plan.semitones, strategy),
          };
          const events = built.events;
          const audit = applyPreservationPolicy(
            auditFaithfulPrincipalVoice(score, analysis, events, plan.semitones),
            policy
          );
          return {
            id: `candidate.${strategy}`,
            strategy,
            status: audit.status === "fail" ? ("rejected" as const) : ("survived" as const),
            events,
            audit,
            metrics: candidateMetrics(events),
            ...(built.phraseSearchEvidence
              ? { phraseSearchEvidence: built.phraseSearchEvidence }
              : {}),
          };
        });
        const survivors = candidates.filter((candidate) => candidate.status === "survived");
        survivors.sort((left, right) => compareCandidatesForPolicy(left, right, policy));
        const best = survivors[0];
        return best
          ? { plan, candidates, best, totalPositionMotion: candidatePositionMotion(best) }
          : { plan, candidates, reason: "Every complete candidate failed Preservation Audit." };
      } catch (error) {
        return {
          plan,
          candidates: [] as ArrangementCandidate[],
          error,
          reason: error instanceof Error ? error.message : "Target realization failed.",
        };
      }
    });
  const completeAttempts = transpositionAttempts.filter(
    (attempt): attempt is (typeof transpositionAttempts)[number] & { best: ArrangementCandidate } =>
      "best" in attempt && attempt.best !== undefined
  );
  completeAttempts.sort(
    (left, right) =>
      preferredTranspositionRank(left.plan.semitones) -
        preferredTranspositionRank(right.plan.semitones) ||
      compareCandidatesForPolicy(left.best, right.best, policy) ||
      left.totalPositionMotion - right.totalPositionMotion ||
      left.plan.semitones - right.plan.semitones
  );
  const selectedAttempt = completeAttempts[0];
  if (!selectedAttempt) {
    const exhausted = transpositionAttempts.find(
      (attempt) => "error" in attempt && attempt.error instanceof PhraseSearchExhaustedError
    );
    if (exhausted && "error" in exhausted) throw exhausted.error;
    throw new Error(
      `No ${options.targetConfiguration.instrumentId} candidate passed Preservation Audit`
    );
  }
  const candidates: ArrangementCandidate[] = strategies.map((strategy) => {
    const built: { events: ArrangementEvent[]; phraseSearchEvidence?: PhraseSearchEvidence } = [
      "baroque-guitar-5",
      "baroque-lute-13",
      "classical-guitar-6",
    ].includes(model.exactInstance()?.profileId ?? "")
      ? buildHistoricalPluckedPhraseCandidate(
          score,
          analysis,
          principalEvents,
          model,
          selectedAttempt.plan.semitones,
          strategy,
          options
        )
      : {
          events: buildCandidateEvents(
            score,
            principalEvents,
            model,
            selectedAttempt.plan.semitones,
            strategy
          ),
        };
    const audit = applyPreservationPolicy(
      auditFaithfulPrincipalVoice(
        score,
        analysis,
        built.events,
        selectedAttempt.plan.semitones,
        options.arrangementPlan
      ),
      policy
    );
    return {
      id: `candidate.${strategy}`,
      strategy,
      status: audit.status === "fail" ? "rejected" : "survived",
      events: built.events,
      audit,
      metrics: candidateMetrics(built.events),
      ...(built.phraseSearchEvidence ? { phraseSearchEvidence: built.phraseSearchEvidence } : {}),
    };
  });
  const finalists = candidates.filter((candidate) => candidate.status === "survived");
  finalists.sort((left, right) => compareCandidatesForPolicy(left, right, policy));
  const selectedCandidate = finalists[0];
  if (!selectedCandidate) {
    const failureCodes = [
      ...new Set(
        candidates.flatMap((candidate) => candidate.audit.findings.map((finding) => finding.code))
      ),
    ];
    throw new Error(
      `No ${options.targetConfiguration.instrumentId} candidate passed Preservation Audit (${failureCodes.join(", ")})`
    );
  }
  selectedCandidate.status = "selected";
  const plan = {
    ...selectedAttempt.plan,
    rationale: `${selectedAttempt.plan.rationale} Selected after comparing ${completeAttempts.length} complete target solution${completeAttempts.length === 1 ? "" : "s"}: faithful policy applies the declared target key preference before target mechanics, so range fit alone does not select the key.`,
    alternatives: transpositionAttempts.map((attempt) => ({
      semitones: attempt.plan.semitones,
      targetKey: attempt.plan.targetKey,
      status: "best" in attempt ? ("complete_solution" as const) : ("rejected" as const),
      selected: attempt === selectedAttempt,
      ...(attempt.best
        ? {
            sourcePitchClassCoverage: attempt.best.metrics.sourcePitchClassCoverage,
            totalPositionMotion: attempt.totalPositionMotion,
            averageFret: attempt.best.metrics.averageFret,
          }
        : {}),
      reason:
        attempt === selectedAttempt
          ? "Selected by the policy comparison over complete realized and audited target events."
          : "best" in attempt
            ? "A complete audited solution existed but another complete solution outranked it."
            : attempt.reason,
    })),
  };
  const transformationReport = buildCompleteTransformationReport(
    score,
    analysis,
    selectedCandidate.events,
    plan.semitones
  );

  return {
    candidates,
    selected: {
      id: options.arrangementId,
      analysisRecordId: analysis.id,
      selectedCandidateId: selectedCandidate.id,
      targetConfiguration: options.targetConfiguration,
      transpositionPlan: plan,
      preservationPolicy: policy,
      events: selectedCandidate.events,
      transformationReport,
      preservationAudit: selectedCandidate.audit,
      createdAt: options.createdAt,
    },
  };
}

function compareCandidatesForPolicy(
  left: ArrangementCandidate,
  right: ArrangementCandidate,
  policy: PreservationPolicy
): number {
  if (policy === "free_paraphrase") {
    return (
      right.metrics.openStringCount - left.metrics.openStringCount ||
      left.metrics.averageFret - right.metrics.averageFret
    );
  }
  if (policy === "idiomatic_adaptation") {
    return (
      left.metrics.averageFret - right.metrics.averageFret ||
      right.metrics.sourcePitchClassCoverage - left.metrics.sourcePitchClassCoverage
    );
  }
  return (
    right.metrics.sourcePitchClassCoverage - left.metrics.sourcePitchClassCoverage ||
    candidatePositionMotion(left) - candidatePositionMotion(right) ||
    left.metrics.averageFret - right.metrics.averageFret ||
    right.metrics.openStringCount - left.metrics.openStringCount
  );
}

function candidatePositionMotion(candidate: ArrangementCandidate): number {
  const modeled = candidate.phraseSearchEvidence?.transitions.reduce(
    (total, transition) =>
      total +
      transition.fretDisplacement +
      transition.courseDisplacement +
      transition.handPositionDelta,
    0
  );
  if (modeled !== undefined) return modeled;
  const representatives = candidate.events.flatMap((event) =>
    event.positions.length
      ? [
          event.positions.reduce((highest, position) =>
            noteToMidi(position.pitch) > noteToMidi(highest.pitch) ? position : highest
          ),
        ]
      : []
  );
  return representatives.slice(1).reduce((total, position, index) => {
    const prior = representatives[index]!;
    return total + Math.abs(position.fret - prior.fret) + Math.abs(position.course - prior.course);
  }, 0);
}

export function arrangeFaithfulBaroqueGuitar(
  score: NormalizedScore,
  analysis: AnalysisRecord,
  model: InstrumentModel,
  options: ArrangementOptions
): ArrangementSearchResult {
  assertAuthorityPathRuntime("authority.ranker.plucked-string-arrangement", "production");
  if (options.targetConfiguration.instrumentId !== "baroque-guitar-5") {
    throw new Error("Baroque-guitar arrangement requires target instrument baroque-guitar-5");
  }
  return arrangeFaithfulPluckedString(score, analysis, model, options);
}

export function auditFaithfulPrincipalVoice(
  score: NormalizedScore,
  analysis: AnalysisRecord,
  arrangedEvents: ArrangementEvent[],
  transpositionSemitones: number,
  arrangementPlan?: ArrangementPlan
): PreservationAudit {
  assertAuthorityPathRuntime("authority.validator.preservation-editorial", "production");
  const target = analysis.preservationTargets.find(
    (candidate) => candidate.kind === "principal_voice"
  );
  if (!target) throw new Error("Principal Voice Preservation Target is missing");
  const findings: PreservationAudit["findings"] = [];

  for (const sourceEventId of target.eventIds) {
    const source = score.events.find((event) => event.id === sourceEventId);
    const arranged = arrangedEvents.find(
      (event) => event.principalVoiceSourceEventId === sourceEventId
    );
    if (!source || source.type !== "note") {
      findings.push({
        targetId: target.id,
        sourceEventId,
        severity: "hard",
        code: "principal.source_missing",
        message: `Protected Principal Voice source event is unavailable: ${sourceEventId}`,
      });
      continue;
    }
    if (!arranged) {
      findings.push({
        targetId: target.id,
        sourceEventId,
        severity: "hard",
        code: "principal.omitted",
        message: `Principal Voice event is omitted: ${sourceEventId}`,
      });
      continue;
    }

    const expectedPitch = transposeNote(source.pitch, transpositionSemitones);
    const highestPitch = arranged.pitches
      .slice()
      .sort((left, right) => noteToMidi(right) - noteToMidi(left))[0];
    if (!arranged.pitches.includes(expectedPitch)) {
      findings.push({
        targetId: target.id,
        sourceEventId,
        arrangementEventId: arranged.id,
        severity: "hard",
        code: "principal.pitch_changed",
        message: `Expected transposed Principal Voice pitch ${expectedPitch} is absent.`,
      });
    }
    if (highestPitch !== expectedPitch) {
      findings.push({
        targetId: target.id,
        sourceEventId,
        arrangementEventId: arranged.id,
        severity: "hard",
        code: "principal.not_top_line",
        message: `Principal Voice ${expectedPitch} is not the sounding top line.`,
      });
    }
    if (compareRational(source.duration, arranged.duration) !== 0) {
      findings.push({
        targetId: target.id,
        sourceEventId,
        arrangementEventId: arranged.id,
        severity: "hard",
        code: "principal.rhythm_changed",
        message: "Principal Voice duration changed.",
      });
    }
    if (
      compareRational(source.onset, arranged.onset) !== 0 ||
      source.measureId !== arranged.measureId
    ) {
      findings.push({
        targetId: target.id,
        sourceEventId,
        arrangementEventId: arranged.id,
        severity: "hard",
        code: "principal.onset_changed",
        message: "Principal Voice onset or measure position changed.",
      });
    }
  }

  const sequenceTarget = analysis.preservationTargets.find(
    (candidate) => candidate.relationshipType === "principal_sequence"
  );
  if (sequenceTarget) {
    const sourceSequence = sequenceTarget.eventIds.flatMap((id) => {
      const event = score.events.find(
        (candidate): candidate is Extract<ScoreEvent, { type: "note" }> =>
          candidate.id === id && candidate.type === "note"
      );
      return event ? [event] : [];
    });
    const arrangedSequence = sequenceTarget.eventIds.flatMap((id) => {
      const event = arrangedEvents.find(
        (candidate) => candidate.principalVoiceSourceEventId === id
      );
      return event ? [event] : [];
    });
    const chronological = arrangedSequence.every(
      (event, index) =>
        index === 0 ||
        absoluteEventOnset(score, arrangedSequence[index - 1]!) <= absoluteEventOnset(score, event)
    );
    const sourceContour = intervalContour(sourceSequence.map((event) => event.pitch));
    const arrangedContour = intervalContour(
      arrangedSequence.map(
        (event) => event.pitches.slice().sort((a, b) => noteToMidi(b) - noteToMidi(a))[0]!
      )
    );
    if (
      arrangedSequence.length !== sourceSequence.length ||
      !chronological ||
      sourceContour.join(",") !== arrangedContour.join(",")
    ) {
      findings.push({
        targetId: sequenceTarget.id,
        severity: "hard",
        code: "principal.sequence_changed",
        message:
          "Principal Voice chronological order or interval contour no longer matches the reviewed source sequence.",
      });
    }
  }

  const cadenceTarget = analysis.preservationTargets.find(
    (candidate) => candidate.relationshipType === "cadential_goal"
  );
  if (cadenceTarget) {
    const cadenceId = cadenceTarget.eventIds.at(-1);
    const sourceCadence = score.events.find(
      (event): event is Extract<ScoreEvent, { type: "note" }> =>
        event.id === cadenceId && event.type === "note"
    );
    const arrangedCadence = arrangedEvents.find(
      (event) => event.principalVoiceSourceEventId === cadenceId
    );
    const lastPrincipalEvent = arrangedEvents
      .filter((event) => event.principalVoiceSourceEventId)
      .slice()
      .sort((left, right) => absoluteEventOnset(score, left) - absoluteEventOnset(score, right))
      .at(-1);
    if (
      !sourceCadence ||
      !arrangedCadence ||
      lastPrincipalEvent?.id !== arrangedCadence.id ||
      !arrangedCadence.pitches.includes(transposeNote(sourceCadence.pitch, transpositionSemitones))
    ) {
      findings.push({
        targetId: cadenceTarget.id,
        sourceEventId: cadenceId,
        arrangementEventId: arrangedCadence?.id,
        severity: "hard",
        code: "principal.cadential_goal_changed",
        message: "Principal Voice no longer reaches the reviewed cadential goal.",
      });
    }
  }

  for (const phraseTarget of analysis.preservationTargets.filter(
    (candidate) => candidate.relationshipType === "phrase_contour"
  )) {
    const sourcePhrase = phraseTarget.eventIds.flatMap((id) => {
      const event = score.events.find(
        (candidate): candidate is Extract<ScoreEvent, { type: "note" }> =>
          candidate.id === id && candidate.type === "note"
      );
      return event ? [event] : [];
    });
    const arrangedPhrase = phraseTarget.eventIds.flatMap((id) => {
      const event = arrangedEvents.find(
        (candidate) => candidate.principalVoiceSourceEventId === id
      );
      return event ? [event] : [];
    });
    const sourceContour = intervalContour(sourcePhrase.map((event) => event.pitch));
    const arrangedContour = intervalContour(
      arrangedPhrase.map(
        (event) => event.pitches.slice().sort((a, b) => noteToMidi(b) - noteToMidi(a))[0]!
      )
    );
    if (
      arrangedPhrase.length !== sourcePhrase.length ||
      sourceContour.join(",") !== arrangedContour.join(",") ||
      arrangedPhrase.some(
        (event, index) =>
          event.measureId !== sourcePhrase[index]!.measureId ||
          compareRational(event.onset, sourcePhrase[index]!.onset) !== 0 ||
          compareRational(event.duration, sourcePhrase[index]!.duration) !== 0
      )
    ) {
      findings.push({
        targetId: phraseTarget.id,
        severity: "hard",
        code: "principal.phrase_contour_changed",
        message:
          "A protected Principal Voice phrase no longer retains its source contour, rhythm, or placement.",
      });
    }
  }

  findings.push(
    ...auditPlannedVoiceObligations(score, arrangedEvents, transpositionSemitones, arrangementPlan)
  );

  const plannedTargetIds = (arrangementPlan?.phraseObligations ?? []).flatMap((obligation) => [
    ...obligation.targetVoices.map((voice) => voice.id),
    ...obligation.relationshipPlan.map((relationship) => relationship.id),
  ]);

  return {
    status: findings.some((finding) => finding.severity === "hard") ? "fail" : "pass",
    targetIds: [
      ...analysis.preservationTargets.map((candidate) => candidate.id),
      ...plannedTargetIds,
    ],
    findings,
  };
}

export function auditPlannedVoiceObligations(
  score: NormalizedScore,
  arrangedEvents: ArrangementEvent[],
  transpositionSemitones: number,
  arrangementPlan?: ArrangementPlan
): PreservationAudit["findings"] {
  const findings: PreservationAudit["findings"] = [];
  for (const obligation of arrangementPlan?.phraseObligations ?? []) {
    for (const targetVoice of obligation.targetVoices) {
      const realized: Array<{
        source: Extract<ScoreEvent, { type: "note" }>;
        arrangement: ArrangementEvent;
        pitch: string;
      }> = [];
      for (const sourceEventId of targetVoice.sourceEventIds) {
        const source = score.events.find(
          (event): event is Extract<ScoreEvent, { type: "note" }> =>
            event.id === sourceEventId && event.type === "note"
        );
        if (!source) continue;
        const arrangement = arrangedEvents.find((event) =>
          event.voiceConstituents?.some(
            (constituent) =>
              constituent.sourceEventId === source.id &&
              constituent.voiceId === targetVoice.sourcePartId
          )
        );
        const constituent = arrangement?.voiceConstituents?.find(
          (item) => item.sourceEventId === source.id && item.voiceId === targetVoice.sourcePartId
        );
        if (!arrangement || !constituent) {
          findings.push({
            targetId: targetVoice.id,
            sourceEventId: source.id,
            severity: "hard",
            code: "voice.obligation_omitted",
            message: `Planned ${targetVoice.role} event disappeared without an explicit transformation.`,
          });
          continue;
        }
        const expected = transposeNote(source.pitch, transpositionSemitones);
        if (noteToMidi(constituent.pitch) % 12 !== noteToMidi(expected) % 12) {
          findings.push({
            targetId: targetVoice.id,
            sourceEventId: source.id,
            arrangementEventId: arrangement.id,
            severity: "hard",
            code: "voice.pitch_identity_changed",
            message: `Planned ${targetVoice.role} pitch identity changed outside its allowed transformations.`,
          });
        }
        if (
          arrangement.measureId !== source.measureId ||
          compareRational(constituent.onset, source.onset) !== 0 ||
          compareRational(constituent.duration, source.duration) !== 0
        ) {
          findings.push({
            targetId: targetVoice.id,
            sourceEventId: source.id,
            arrangementEventId: arrangement.id,
            severity: "hard",
            code: "voice.phrase_timing_changed",
            message: `Planned ${targetVoice.role} phrase timing changed without authorization.`,
          });
        }
        realized.push({ source, arrangement, pitch: constituent.pitch });
      }
      for (const restEventId of targetVoice.restEventIds) {
        const rest = score.events.find(
          (event): event is Extract<ScoreEvent, { type: "rest" }> =>
            event.id === restEventId && event.type === "rest"
        );
        if (!rest) continue;
        const restEnd = addRational(rest.onset, rest.duration);
        const violating = arrangedEvents.find(
          (event) =>
            event.measureId === rest.measureId &&
            event.voiceConstituents?.some(
              (voice) =>
                voice.voiceId === targetVoice.sourcePartId &&
                compareRational(voice.onset, rest.onset) >= 0 &&
                compareRational(voice.onset, restEnd) < 0
            )
        );
        if (violating) {
          findings.push({
            targetId: targetVoice.id,
            sourceEventId: rest.id,
            arrangementEventId: violating.id,
            severity: "hard",
            code: "voice.rest_violated",
            message: `Planned ${targetVoice.role} activity sounds inside an explicit source rest.`,
          });
        }
      }
      if (targetVoice.continuity === "required") {
        for (let index = 1; index < realized.length; index += 1) {
          const prior = realized[index - 1]!;
          const current = realized[index]!;
          const sourceMotion = noteToMidi(current.source.pitch) - noteToMidi(prior.source.pitch);
          const targetMotion = noteToMidi(current.pitch) - noteToMidi(prior.pitch);
          const disproportionateLeap =
            Math.abs(targetMotion) > Math.max(12, Math.abs(sourceMotion) + 7);
          if (disproportionateLeap) {
            findings.push({
              targetId: targetVoice.id,
              sourceEventId: current.source.id,
              arrangementEventId: current.arrangement.id,
              severity: "hard",
              code: "voice.continuity_jump",
              message: `Planned ${targetVoice.role} continuity contains an unplanned registral jump.`,
            });
          }
        }
      }
    }
    for (const cadenceId of obligation.harmonicPlan.cadenceGoalEventIds) {
      const targetVoice = obligation.targetVoices.find((voice) =>
        voice.sourceEventIds.includes(cadenceId)
      );
      if (
        targetVoice &&
        !arrangedEvents.some((event) =>
          event.voiceConstituents?.some((constituent) => constituent.sourceEventId === cadenceId)
        )
      ) {
        findings.push({
          targetId: targetVoice.id,
          sourceEventId: cadenceId,
          severity: "hard",
          code: "voice.cadential_goal_omitted",
          message: `Planned ${targetVoice.role} does not reach its cadential goal.`,
        });
      }
    }
  }
  return findings;
}

function absoluteEventOnset(
  score: NormalizedScore,
  event: Pick<ScoreEvent | ArrangementEvent, "measureId" | "onset">
): number {
  let result = 0;
  for (const measure of score.measures) {
    if (measure.id === event.measureId) break;
    result += measure.duration.numerator / measure.duration.denominator;
  }
  return result + event.onset.numerator / event.onset.denominator;
}

function intervalContour(pitches: string[]): number[] {
  return pitches.slice(1).map((pitch, index) => noteToMidi(pitch) - noteToMidi(pitches[index]!));
}

function enumerateTranspositionPlans(
  score: NormalizedScore,
  principalEvents: ScoreEvent[],
  model: InstrumentModel,
  instrument: TargetConfiguration["instrumentId"]
): ArrangementScore["transpositionPlan"][] {
  const notes = principalEvents.filter(
    (event): event is Extract<ScoreEvent, { type: "note" }> => event.type === "note"
  );
  const fits = (interval: number) =>
    notes.every(
      (event) => principalPositions(model, transposeNote(event.pitch, interval)).length > 0
    );
  const feasibleIntervals: number[] = PREFERRED_TRANSPOSITION_INTERVALS.filter(fits);
  // A high soprano can sit beyond every preferred key change yet fit the
  // lute in the original key by moving the whole voice down an octave.
  if (!feasibleIntervals.length && instrument === "baroque-lute-13" && fits(-12)) {
    feasibleIntervals.push(-12);
  }
  if (feasibleIntervals.length === 0) {
    throw new Error(
      "Principal Voice cannot fit the target instrument range under a uniform transposition"
    );
  }
  return feasibleIntervals.map((semitones) => ({
    sourceKey: score.key,
    targetKey: transposeKey(score.key, semitones),
    semitones,
    rationale:
      semitones === 0
        ? "The source key fits the complete Principal Voice on the target instrument."
        : `Uniformly transpose ${semitones} semitones so every Principal Voice event is playable while preserving intervals and rhythm.`,
  }));
}

const PREFERRED_TRANSPOSITION_INTERVALS = [0, -5, 5, -7, 7, -2, -3] as const;

function preferredTranspositionRank(semitones: number): number {
  const index = PREFERRED_TRANSPOSITION_INTERVALS.indexOf(
    semitones as (typeof PREFERRED_TRANSPOSITION_INTERVALS)[number]
  );
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

function sanzAlfabetoChoice(
  melodyPitch: string,
  sourcePitchClasses: readonly number[],
  model: InstrumentModel
): { pitches: string[]; positions: ArrangementPosition[] } | undefined {
  if (noteToMidi(melodyPitch) !== noteToMidi("G4")) return undefined;
  const chordPitchClasses = new Set([
    noteToMidi("G3") % 12,
    noteToMidi("B3") % 12,
    noteToMidi("D4") % 12,
  ]);
  if (sourcePitchClasses.some((pitchClass) => !chordPitchClasses.has(pitchClass))) return undefined;
  const positions = SANZ_G_MAJOR_ALFABETO.shapeFrets.map((fret, index) => {
    const course = index + 1;
    const pitches = model.soundingPitches(course, fret);
    return {
      course,
      fret,
      pitch: pitches.reduce((highest, pitch) =>
        noteToMidi(pitch) > noteToMidi(highest) ? pitch : highest
      ),
      quality:
        fret === 0 ? ("open" as const) : fret <= 4 ? ("low_fret" as const) : ("high_fret" as const),
    };
  });
  if (!model.isPlayable(positions).ok) return undefined;
  const pitches = positions.flatMap((position) =>
    model.soundingPitches(position.course, position.fret)
  );
  if (Math.max(...pitches.map(noteToMidi)) !== noteToMidi(melodyPitch)) return undefined;
  return { positions, pitches };
}

function planBaroqueGuitarGesture(
  positions: readonly ArrangementPosition[],
  soundingPitches: readonly string[],
  policy: BaroqueGuitarPunteadoPolicy = BASELINE_PUNTEADO_POLICY
): BaroqueGuitarGesture | undefined {
  const attackCourses = [...new Set(positions.map(({ course }) => course))].sort((a, b) => a - b);
  if (attackCourses.length === 0) return undefined;
  const contiguousAttack = attackCourses.every(
    (course, index) => index === 0 || course === attackCourses[index - 1]! + 1
  );
  const isSanzA =
    attackCourses.length === 5 &&
    SANZ_G_MAJOR_ALFABETO.shapeFrets.every(
      (fret, index) => positions.find(({ course }) => course === index + 1)?.fret === fret
    );
  if (isSanzA) {
    return {
      technique: "alfabeto",
      attackCourses,
      contiguousAttack: true,
      soundingPitches: [...soundingPitches],
      rightHandFingers: [],
      strokeDirection: "down",
      notationAttack: "successive",
      alfabeto: {
        ...SANZ_G_MAJOR_ALFABETO,
        shapeFrets: [...SANZ_G_MAJOR_ALFABETO.shapeFrets],
      },
    };
  }
  if (attackCourses.length <= policy.consequence.maximumSimultaneousAttacks) {
    const fingers = policy.consequence.rightHandFingers;
    return {
      technique: "punteado",
      attackCourses,
      contiguousAttack,
      soundingPitches: [...soundingPitches],
      rightHandFingers: attackCourses
        .slice()
        .sort((a, b) => b - a)
        .map((course, index) => ({ course, finger: fingers[index]! })),
      notationAttack: "simultaneous",
      appliedKnowledge: {
        packId: policy.packId,
        version: policy.version,
        authorityLane: policy.authorityLane,
        citationLocator: policy.citation.locator,
      },
    };
  }
  if (!contiguousAttack) return undefined;
  return {
    technique: "rasgueado",
    attackCourses,
    contiguousAttack: true,
    soundingPitches: [...soundingPitches],
    rightHandFingers: [],
    strokeDirection: "down",
    notationAttack: "successive",
  };
}

export function validateBaroqueGuitarGesture(
  gesture: BaroqueGuitarGesture,
  policy: BaroqueGuitarPunteadoPolicy = BASELINE_PUNTEADO_POLICY
): string[] {
  const failures: string[] = [];
  if (
    gesture.technique === "punteado" &&
    gesture.attackCourses.length > policy.consequence.maximumSimultaneousAttacks
  )
    failures.push("baroque_guitar.punteado_oversized_attack");
  if (
    gesture.technique === "punteado" &&
    gesture.rightHandFingers.length !== gesture.attackCourses.length
  )
    failures.push("baroque_guitar.punteado_resource_mismatch");
  if (gesture.technique !== "punteado" && !gesture.contiguousAttack)
    failures.push("baroque_guitar.rasgueado_interior_course_skip");
  if (gesture.technique === "alfabeto" && !gesture.alfabeto)
    failures.push("baroque_guitar.alfabeto_shape_missing");
  return failures;
}

export function auditBaroqueGuitarIdiom(
  events: readonly ArrangementEvent[],
  policy: BaroqueGuitarPunteadoPolicy = BASELINE_PUNTEADO_POLICY
): string[] {
  const sounding = events.filter((event) => event.type !== "rest");
  const failures = sounding.flatMap((event) =>
    event.baroqueGuitarGesture
      ? validateBaroqueGuitarGesture(event.baroqueGuitarGesture, policy)
      : ["baroque_guitar.gesture_missing"]
  );
  if (
    sounding.length > 1 &&
    sounding.every(({ baroqueGuitarGesture }) => baroqueGuitarGesture?.technique === "punteado") &&
    sounding.some(
      ({ positions }) =>
        positions.length === 5 &&
        SANZ_G_MAJOR_ALFABETO.shapeFrets.every(
          (fret, index) => positions.find(({ course }) => course === index + 1)?.fret === fret
        )
    )
  ) {
    failures.push("baroque_guitar.non_idiomatic_all_punteado_reduction");
  }
  return [...new Set(failures)];
}

export function planBaroqueLuteGesture(
  positions: readonly ArrangementPosition[],
  model: InstrumentModel
): BaroqueLuteGesture | undefined {
  const instance = model.exactInstance();
  if (!instance || positions.length === 0) return undefined;
  if (positions.length > 3) return undefined;
  const ordered = positions.slice().sort((left, right) => right.course - left.course);
  const rightHandAssignments = ordered
    .map(({ course }, index) => ({
      course,
      finger: index === 0 ? ("p" as const) : (["i", "m"] as const)[index - 1]!,
    }))
    .sort((left, right) => left.course - right.course);
  return {
    stoppedReachMillimeters: model.stoppedReachMillimeters(positions) ?? 0,
    maximumStoppedReachMillimeters: BAROQUE_LUTE_MAX_STOPPED_REACH_MM,
    rightHandAssignments,
    notationIdentities: positions
      .map(({ course }) => ({
        course,
        identity: instance.courses.find((candidate) => candidate.course === course)!
          .notationIdentity,
      }))
      .sort((left, right) => left.course - right.course),
    course13IdentityStatus:
      instance.courses.find(({ course }) => course === 13)?.notationIdentity === "?"
        ? "unresolved"
        : "configured",
    allocationBasis: "instrument_profile_mechanics",
  };
}

export function auditBaroqueLuteIdiom(
  events: readonly ArrangementEvent[],
  model: InstrumentModel
): string[] {
  const instance = model.exactInstance();
  if (!instance?.scaleLength) return ["baroque_lute.scale_length_missing"];
  const failures: string[] = [];
  for (const event of events.filter(({ type }) => type !== "rest")) {
    const gesture = event.baroqueLuteGesture;
    if (!gesture) {
      failures.push("baroque_lute.gesture_missing");
      continue;
    }
    if (gesture.stoppedReachMillimeters > gesture.maximumStoppedReachMillimeters)
      failures.push("baroque_lute.physical_reach_exceeded");
    const fingers = gesture.rightHandAssignments.map(({ finger }) => finger);
    if (new Set(fingers).size !== fingers.length)
      failures.push("baroque_lute.right_hand_resource_collision");
    const thumbCourse = Math.max(...gesture.rightHandAssignments.map(({ course }) => course));
    if (
      gesture.rightHandAssignments.some(
        ({ course, finger }) =>
          (course === thumbCourse && finger !== "p") || (course !== thumbCourse && finger === "p")
      )
    )
      failures.push("baroque_lute.right_hand_allocation_invalid");
    if (
      gesture.notationIdentities.some(
        ({ course, identity }) =>
          instance.courses.find((candidate) => candidate.course === course)?.notationIdentity !==
          identity
      )
    )
      failures.push("baroque_lute.notation_identity_mismatch");
  }
  return [...new Set(failures)];
}

function stabilizeClassicalHeldPositions(
  positions: readonly ArrangementPosition[],
  voiceConstituents: NonNullable<ArrangementEvent["voiceConstituents"]>,
  priorPositions: readonly ArrangementPosition[],
  eventId: string
): ArrangementPosition[] | undefined {
  const attackCourses = new Set(voiceConstituents.map(({ position }) => position.course));
  const stabilized: ArrangementPosition[] = [];
  for (const position of positions) {
    if (attackCourses.has(position.course)) {
      stabilized.push(position);
      continue;
    }
    const prior = priorPositions.find(
      (candidate) =>
        candidate.course === position.course &&
        candidate.fret === position.fret &&
        noteToMidi(candidate.pitch) === noteToMidi(position.pitch)
    );
    if (!prior) return undefined;
    stabilized.push({ ...prior, sustainThroughEventId: eventId });
  }
  return stabilized;
}

function planClassicalGuitarGesture(
  positions: readonly ArrangementPosition[],
  voiceConstituents: NonNullable<ArrangementEvent["voiceConstituents"]>,
  priorEvents: readonly ArrangementEvent[]
): ClassicalGuitarGesture | undefined {
  if (voiceConstituents.length === 0) return undefined;
  const priorPrincipalFinger = priorEvents
    .flatMap(({ classicalGuitarGesture }) => classicalGuitarGesture?.rightHandAssignments ?? [])
    .filter(({ voiceRole }) => voiceRole === "principal_voice")
    .at(-1)?.finger;
  const principalFinger = priorPrincipalFinger === "i" ? ("m" as const) : ("i" as const);
  const rightHandAssignments = voiceConstituents
    .map((voice) => ({
      course: voice.position.course,
      finger: voice.role === "principal_voice" ? principalFinger : ("p" as const),
      voiceId: voice.voiceId,
      voiceRole:
        voice.role === "principal_voice" ? ("principal_voice" as const) : ("bass" as const),
    }))
    .sort((left, right) => left.course - right.course);
  if (
    new Set(rightHandAssignments.map(({ course }) => course)).size !==
      rightHandAssignments.length ||
    new Set(rightHandAssignments.map(({ finger }) => finger)).size !== rightHandAssignments.length
  ) {
    return undefined;
  }
  const attackCourses = rightHandAssignments.map(({ course }) => course).sort((a, b) => a - b);
  return {
    rightHandAssignments,
    attackCourses,
    heldCourses: positions
      .filter(({ course }) => !attackCourses.includes(course))
      .map(({ course }) => course)
      .sort((a, b) => a - b),
    allocationBasis: "independent_voice_mechanics",
  };
}

export function auditClassicalGuitarIdiom(
  events: readonly ArrangementEvent[],
  model: InstrumentModel
): string[] {
  const failures: string[] = [];
  let priorPositions: readonly ArrangementPosition[] = [];
  for (const event of events.filter(({ type }) => type !== "rest")) {
    const gesture = event.classicalGuitarGesture;
    if (!gesture) {
      failures.push("classical_guitar.gesture_missing");
      continue;
    }
    if (!model.isPlayable(event.positions).ok)
      failures.push("classical_guitar.left_hand_unplayable");
    const attacks = event.voiceConstituents ?? [];
    if (
      attacks.length !== gesture.rightHandAssignments.length ||
      attacks.some(
        (voice) =>
          !gesture.rightHandAssignments.some(
            (assignment) =>
              assignment.course === voice.position.course &&
              assignment.voiceId === voice.voiceId &&
              assignment.voiceRole ===
                (voice.role === "principal_voice" ? "principal_voice" : "bass")
          )
      )
    )
      failures.push("classical_guitar.attack_voice_mismatch");
    if (
      gesture.rightHandAssignments.some(
        ({ finger, voiceRole }) =>
          (voiceRole === "bass" && finger !== "p") ||
          (voiceRole === "principal_voice" && finger === "p")
      )
    )
      failures.push("classical_guitar.right_hand_allocation_invalid");
    if (
      new Set(gesture.rightHandAssignments.map(({ finger }) => finger)).size !==
      gesture.rightHandAssignments.length
    )
      failures.push("classical_guitar.right_hand_resource_collision");
    for (const course of gesture.heldCourses) {
      const current = event.positions.find((position) => position.course === course);
      const prior = priorPositions.find((position) => position.course === course);
      if (
        !current ||
        !prior ||
        current.fret !== prior.fret ||
        noteToMidi(current.pitch) !== noteToMidi(prior.pitch)
      )
        failures.push("classical_guitar.held_voice_relocated");
    }
    priorPositions = event.positions;
  }
  return [...new Set(failures)];
}

function buildHistoricalPluckedPhraseCandidate(
  score: NormalizedScore,
  analysis: AnalysisRecord,
  principalEvents: Array<
    Extract<ScoreEvent, { type: "note" }> | Extract<ScoreEvent, { type: "rest" }>
  >,
  model: InstrumentModel,
  semitones: number,
  strategy: "source-coverage" | "economical-fingering",
  options: ArrangementOptions
): { events: ArrangementEvent[]; phraseSearchEvidence: PhraseSearchEvidence } {
  const instance = model.exactInstance();
  if (
    !instance ||
    !["baroque-guitar-5", "baroque-lute-13", "classical-guitar-6"].includes(instance.profileId)
  ) {
    throw new Error("Historical phrase search requires an exact supported Instrument Instance");
  }
  const limits = options.phraseSearch ?? {
    frontierWidth: 32,
    maximumExpandedStates: 10_000,
  };
  if (limits.frontierWidth < 1 || limits.maximumExpandedStates < 1) {
    throw new Error("Phrase-search limits must be positive integers");
  }
  const baroqueGuitar = instance.profileId === "baroque-guitar-5";
  const baroqueLute = instance.profileId === "baroque-lute-13";
  const classicalGuitar = instance.profileId === "classical-guitar-6";
  const technique = baroqueGuitar
    ? selectBaroqueGuitarTechnique(options.performanceBrief, instance)
    : baroqueLute
      ? "right_hand_thumb"
      : "right_hand_fingering_unknown";
  const styleBrise = baroqueLute
    ? styleBriseAuthorization(options.arrangementPlan, analysis)
    : {
        status: "not_applied" as const,
        planDecisionIds: [],
        historicalClaimIds: [],
        rationale: "Style brisé is not applicable to this target adapter.",
      };
  const effectiveFrontierWidth = Math.min(limits.frontierWidth, 8);
  let expandedStates = 0;
  let frontier: PhraseState[] = [
    {
      events: [],
      positions: [],
      occupiedFingers: [],
      barreFrets: [],
      heldNotes: [],
      occupiedCourses: [],
      technique,
      transitions: [],
      bassStops: 0,
      registerDisplacement: 0,
      cost: 0,
    },
  ];

  for (const [index, sourceEvent] of principalEvents.entries()) {
    const eventId = `arrangement-event.${strategy}.${index + 1}`;
    if (sourceEvent.type === "rest") {
      frontier = frontier.map((state) => ({
        ...state,
        events: [
          ...state.events,
          {
            id: eventId,
            type: "rest",
            measureId: sourceEvent.measureId,
            onset: sourceEvent.onset,
            duration: sourceEvent.duration,
            pitches: [],
            positions: [],
            sourceEventIds: [sourceEvent.id],
          },
        ],
        heldNotes: [],
      }));
      continue;
    }

    const melodyPitch = transposeNote(sourceEvent.pitch, semitones);
    const sourceHarmony = sourceEventsAt(score, sourceEvent.measureId, sourceEvent.onset);
    const requiredParts = new Set(
      plannedActiveVoiceParts(
        options.arrangementPlan,
        sourceHarmony.map((event) => event.id)
      )
    );
    const realizationParts =
      requiredParts.size > 0
        ? requiredParts
        : classicalGuitar
          ? new Set(defaultClassicalTwoVoiceParts(score, sourceEvent.partId))
          : requiredParts;
    const requiredSourceEventIds = sourceHarmony
      .filter((event) => event.id !== sourceEvent.id && requiredParts.has(event.partId))
      .map((event) => event.id);
    const plannedHarmony = baroqueGuitar
      ? sourceHarmony
      : realizationParts.size
        ? sourceHarmony.filter((event) => realizationParts.has(event.partId))
        : sourceHarmony;
    const generatedChoices = enumerateVoicings(
      melodyPitch,
      plannedHarmony,
      model,
      semitones,
      sourceEvent.id,
      Boolean(options.arrangementPlan?.phraseObligations?.length)
    );
    const alfabeto = baroqueGuitar
      ? sanzAlfabetoChoice(
          melodyPitch,
          sourceHarmony.map((event) => noteToMidi(transposeNote(event.pitch, semitones)) % 12),
          model
        )
      : undefined;
    // Pitch class alone lets a low cadence collapse into a treble unison.
    // Prefer the transposed register of each required voice once at its
    // attack, leaving octave alternatives available for difficult grips.
    const registerDisplacement = new Map<VoicingChoice, number>();
    if (
      baroqueLute &&
      requiredParts.size &&
      (options.preservationPolicy ?? "faithful_reduction") === "faithful_reduction"
    ) {
      const attacks = plannedHarmony.filter(
        (note) => note.id !== sourceEvent.id && compareRational(note.onset, sourceEvent.onset) === 0
      );
      for (const choice of generatedChoices) {
        let distance = 0;
        for (const note of attacks) {
          const index = choice.sourceEventIds.indexOf(note.id);
          if (index >= 0)
            distance += Math.abs(
              noteToMidi(choice.positions[index + 1]!.pitch) - noteToMidi(note.pitch) - semitones
            );
        }
        registerDisplacement.set(choice, distance);
      }
    }
    const displacement = (choice: VoicingChoice) => registerDisplacement.get(choice) ?? 0;
    const choices = [
      ...generatedChoices,
      ...(alfabeto
        ? [
            {
              ...alfabeto,
              sourceEventIds: sourceHarmony
                .filter((event) => event.id !== sourceEvent.id)
                .map((event) => event.id),
              sourcePitchClassCoverage: 1,
              averageFret:
                alfabeto.positions.reduce((sum, position) => sum + position.fret, 0) /
                alfabeto.positions.length,
              openStringCount: alfabeto.positions.filter(({ fret }) => fret === 0).length,
            },
          ]
        : []),
    ]
      .filter(
        (choice) =>
          (!baroqueLute || choice.positions.length <= 3) &&
          requiredSourceEventIds.every((sourceId) => choice.sourceEventIds.includes(sourceId))
      )
      .sort((left, right) =>
        strategy === "source-coverage"
          ? right.sourcePitchClassCoverage - left.sourcePitchClassCoverage ||
            bassStops(left) - bassStops(right) ||
            displacement(left) - displacement(right) ||
            right.openStringCount - left.openStringCount ||
            left.averageFret - right.averageFret
          : bassStops(left) - bassStops(right) ||
            displacement(left) - displacement(right) ||
            left.averageFret - right.averageFret ||
            right.sourcePitchClassCoverage - left.sourcePitchClassCoverage ||
            right.openStringCount - left.openStringCount
      );
    const heldLuteNotes =
      baroqueLute && requiredParts.size
        ? plannedHarmony.filter((note) => compareRational(note.onset, sourceEvent.onset) < 0)
        : [];
    const successors: PhraseState[] = [];
    const rejected = { principalPosition: 0, violentJump: 0, fingering: 0, voicePlan: 0 };
    for (const state of frontier) {
      const held = heldLuteNotes.map(({ id }) => {
        const attack = state.events.find((event) => event.sourceEventIds.includes(id));
        return attack?.voiceConstituents?.find((voice) => voice.sourceEventId === id);
      });
      // Constrain each path before pruning. A held voice cannot move to another
      // course or octave, even if that voicing ranks higher for the new melody.
      const compatible = held.length
        ? choices.filter((choice) =>
            held.every((voice) => {
              if (!voice) return false;
              // Guided choices put the principal first, then one position per source ID.
              const index = choice.sourceEventIds.indexOf(voice.sourceEventId);
              const next = choice.positions[index + 1];
              return (
                index >= 0 &&
                next?.course === voice.position.course &&
                next.fret === voice.position.fret
              );
            })
          )
        : choices;
      rejected.voicePlan += choices.length - compatible.length;
      for (const choice of compatible.slice(0, 12)) {
        expandedStates += 1;
        if (expandedStates > limits.maximumExpandedStates) {
          throw new PhraseSearchExhaustedError(
            `${instance.profileId} bounded phrase search exhausted after ${limits.maximumExpandedStates} expanded states; no impossibility claim is made`,
            expandedStates,
            limits.maximumExpandedStates
          );
        }
        let positions = annotatePhraseFingering(
          choice.positions,
          eventId,
          sourceEvent.tie === "start" ? `arrangement-event.${strategy}.${index + 2}` : undefined,
          classicalGuitar ? state.positions : [],
          classicalGuitar ? state.events.at(-1)?.id : undefined
        );
        let voiceConstituents =
          classicalGuitar || options.arrangementPlan?.phraseObligations?.length
            ? buildTargetVoiceConstituents(
                score,
                sourceEvent,
                sourceHarmony,
                choice,
                positions,
                semitones,
                options.arrangementPlan,
                classicalGuitar
              )
            : [];
        if (classicalGuitar) {
          const stabilized = stabilizeClassicalHeldPositions(
            positions,
            voiceConstituents,
            state.positions,
            eventId
          );
          if (!stabilized) {
            rejected.voicePlan += 1;
            continue;
          }
          positions = stabilized;
          voiceConstituents = voiceConstituents.map((voice) => ({
            ...voice,
            position:
              positions.find(
                ({ course, fret }) =>
                  course === voice.position.course && fret === voice.position.fret
              ) ?? voice.position,
          }));
        }
        const principalPosition = positions.find((position) =>
          model
            .soundingPitches(position.course, position.fret)
            .some((pitch) => noteToMidi(pitch) === noteToMidi(melodyPitch))
        );
        if (!principalPosition) {
          rejected.principalPosition += 1;
          continue;
        }
        const gesture = baroqueGuitar
          ? planBaroqueGuitarGesture(positions, choice.pitches, options.baroqueGuitarPunteadoPolicy)
          : undefined;
        if (
          baroqueGuitar &&
          (!gesture ||
            validateBaroqueGuitarGesture(gesture, options.baroqueGuitarPunteadoPolicy).length > 0)
        ) {
          rejected.fingering += 1;
          continue;
        }
        const luteGesture = baroqueLute ? planBaroqueLuteGesture(positions, model) : undefined;
        if (baroqueLute && !luteGesture) {
          rejected.fingering += 1;
          continue;
        }
        const classicalGesture = classicalGuitar
          ? planClassicalGuitarGesture(positions, voiceConstituents, state.events)
          : undefined;
        if (classicalGuitar && !classicalGesture) {
          rejected.fingering += 1;
          continue;
        }
        const eventTechnique =
          gesture?.technique ??
          (luteGesture ? "lute_thumb_i_m" : classicalGesture ? "classical_two_voice" : technique);
        const handPosition = positionCentroid(positions);
        const transition = buildPhraseTransition(
          state,
          eventId,
          principalPosition,
          positions,
          handPosition,
          eventTechnique,
          instance.profileId,
          instance.scaleLength?.value,
          styleBrise.status === "applied",
          sourceHarmony.map((event) => ({ voiceId: event.partId, duration: event.duration })),
          options.baroqueGuitarPunteadoPolicy
        );
        if (classicalGesture) transition.heldPitchCount = classicalGesture.heldCourses.length;
        if (baroqueGuitar && transition.violentCrossNeckJump) {
          rejected.violentJump += 1;
          continue;
        }
        const occupiedFingers = positions.flatMap((position) =>
          position.leftHandFinger
            ? [{ finger: position.leftHandFinger, fret: position.fret, course: position.course }]
            : []
        );
        if (!fingerOccupationIsPossible(occupiedFingers)) {
          rejected.fingering += 1;
          continue;
        }
        const requiredActiveParts = plannedActiveVoiceParts(
          options.arrangementPlan,
          sourceHarmony.map((event) => event.id)
        );
        if (
          requiredActiveParts.some(
            (partId) =>
              !voiceConstituents.some((voice) => voice.voiceId === partId) &&
              !state.events.some((priorEvent) =>
                priorEvent.voiceConstituents?.some(
                  (voice) =>
                    voice.voiceId === partId && requiredSourceEventIds.includes(voice.sourceEventId)
                )
              )
          )
        ) {
          rejected.voicePlan += 1;
          continue;
        }
        if (
          options.arrangementPlan?.phraseObligations?.length &&
          hasUnplannedVoiceJump(score, state.events, voiceConstituents)
        ) {
          rejected.voicePlan += 1;
          continue;
        }
        const arranged: ArrangementEvent = {
          id: eventId,
          type: choice.pitches.length > 1 ? "chord" : "note",
          measureId: sourceEvent.measureId,
          onset: sourceEvent.onset,
          duration: sourceEvent.duration,
          pitches: choice.pitches,
          positions,
          sourceEventIds: Array.from(new Set([sourceEvent.id, ...choice.sourceEventIds])),
          principalVoiceSourceEventId: sourceEvent.id,
          ...(voiceConstituents.length ? { voiceConstituents } : {}),
          ...(gesture ? { baroqueGuitarGesture: gesture } : {}),
          ...(luteGesture ? { baroqueLuteGesture: luteGesture } : {}),
          ...(classicalGesture ? { classicalGuitarGesture: classicalGesture } : {}),
          ...(classicalGuitar
            ? {
                notationSemantics: {
                  voiceId: sourceEvent.partId,
                  voiceLayer: 1,
                  stemDirection: "up" as const,
                  writtenPitches: choice.pitches.map(raiseWrittenOctave),
                  soundingPitches: choice.pitches,
                  writtenToSoundingSemitones: -12,
                  duration: sourceEvent.duration,
                  tie: sourceEvent.tie ?? ("none" as const),
                },
              }
            : {}),
        };
        successors.push({
          events: [...state.events, arranged],
          positions,
          principalPosition,
          handPosition,
          occupiedFingers,
          barreFrets: Array.from(
            new Set(
              positions.filter((position) => position.barreId).map((position) => position.fret)
            )
          ),
          heldNotes: sourceEvent.tie === "start" ? choice.pitches : [],
          occupiedCourses: positions.map((position) => position.course),
          technique: eventTechnique,
          transitions: [...state.transitions, transition],
          bassStops: state.bassStops + bassStops(choice),
          registerDisplacement: state.registerDisplacement + displacement(choice),
          cost: state.cost + phraseChoiceCost(choice, transition, strategy, state.positions),
        });
      }
    }
    if (successors.length === 0) {
      throw new PhraseSearchExhaustedError(
        `${instance.profileId} bounded phrase search found no surviving state at Principal Voice event ${sourceEvent.id} after examining ${choices.length} planned voicing(s) from ${frontier.length} state(s) (${JSON.stringify(rejected)}); no impossibility claim is made`,
        expandedStates,
        limits.maximumExpandedStates
      );
    }
    frontier = deduplicatePhraseStates(successors)
      .sort(comparePhraseStates)
      .slice(0, effectiveFrontierWidth);
  }

  const idiomaticFrontier = baroqueGuitar
    ? frontier.filter(
        (state) =>
          auditBaroqueGuitarIdiom(state.events, options.baroqueGuitarPunteadoPolicy).length === 0
      )
    : frontier;
  if (idiomaticFrontier.length === 0) {
    throw new PhraseSearchExhaustedError(
      `${instance.profileId} bounded phrase search found no phrase-level idiomatic realization`,
      expandedStates,
      limits.maximumExpandedStates
    );
  }
  const selected = idiomaticFrontier.sort(comparePhraseStates)[0]!;
  const referenceComparison = baroqueGuitar
    ? undefined
    : compareWithEventLocalFirstFit(
        selected.events,
        buildCandidateEvents(score, principalEvents, model, semitones, strategy)
      );
  return {
    events: selected.events,
    phraseSearchEvidence: {
      schemaVersion: 1,
      arrangementPlanId: options.arrangementPlan?.id,
      performanceBriefId: options.performanceBrief?.id,
      instrumentInstanceDigest: instance.contentDigest,
      completeness: "bounded",
      expandedStates,
      maximumExpandedStates: limits.maximumExpandedStates,
      frontierWidth: effectiveFrontierWidth,
      stateDimensions: baroqueGuitar
        ? [
            "left_hand_fingers",
            "barre_frets",
            "hand_position",
            "held_notes",
            "occupied_courses",
            "exact_stringing",
            "applicable_technique",
          ]
        : baroqueLute
          ? [
              "left_hand_stopped_courses",
              "right_hand_diapason_access",
              "prepared_bass_courses",
              "resonating_bass_courses",
              "damping_requirements",
              "held_notes",
              "voice_lineage",
              "exact_bass_tuning",
              "style_brise_authorization",
            ]
          : [
              "left_hand_position",
              "finger_occupation",
              "barre_frets",
              "guide_fingers",
              "sustained_positions",
              "active_voice_durations",
              "standard_notation_voices",
              "right_hand_scope_disclosure",
            ],
      techniqueApplicability: instance.techniqueApplicability.map((claim) => ({
        technique: claim.technique,
        status: claim.status,
        evidenceIds: claim.evidenceIds,
      })),
      ...(baroqueGuitar
        ? {
            bassCapability: {
              status: instance.courses.some((course) =>
                course.strings.some((string) => noteToMidi(string.openPitch) < noteToMidi("G3"))
              )
                ? ("bourdon_available" as const)
                : ("reentrant_limited" as const),
              lowestSoundingPitch: model.soundingRange().lowest,
              bourdonCourses: instance.courses
                .filter((course) =>
                  course.strings.some((string) => noteToMidi(string.openPitch) < noteToMidi("G3"))
                )
                .map((course) => course.course),
              rationale:
                "Bass claims derive from the exact constituent-string set; re-entrant courses are not treated as a complete low foundation.",
            },
          }
        : baroqueLute
          ? {
              luteTechniqueEvidence: {
                stoppedCourseCount: instance.courses.filter((course) => course.stopped).length,
                diapasonCount: model.diapasonPitches().size,
                rightHandBassAccess: "represented" as const,
                bassPreparation: "represented" as const,
                resonance: "represented" as const,
                damping: "represented" as const,
                sustain: "represented" as const,
                voiceLineage: "represented" as const,
                styleBrise,
              },
            }
          : {
              classicalTechniqueEvidence: {
                leftHandScope: "represented" as const,
                rightHandScope: "represented" as const,
                rightHandRationale:
                  "Every retained voice attack has an explicit collision-free right-hand resource; held courses remain physically stable without reattack.",
                independentVoiceDuration: "represented" as const,
                standardNotationVoices: "represented" as const,
              },
            }),
      ...(referenceComparison ? { referenceComparison } : {}),
      transitions: selected.transitions,
    },
  };
}

function compareWithEventLocalFirstFit(
  selected: ArrangementEvent[],
  reference: ArrangementEvent[]
): NonNullable<PhraseSearchEvidence["referenceComparison"]> {
  const selectedSummary = physicalMotionSummary(selected);
  const referenceSummary = physicalMotionSummary(reference);
  return {
    reference: "event_local_first_fit",
    selectedTotalMotion: selectedSummary.totalMotion,
    referenceTotalMotion: referenceSummary.totalMotion,
    selectedMaximumHandShift: selectedSummary.maximumHandShift,
    referenceMaximumHandShift: referenceSummary.maximumHandShift,
    selectedDiapasonPreparations: selectedSummary.diapasonPreparations,
    referenceDiapasonPreparations: referenceSummary.diapasonPreparations,
  };
}

function physicalMotionSummary(events: ArrangementEvent[]): {
  totalMotion: number;
  maximumHandShift: number;
  diapasonPreparations: number;
} {
  let totalMotion = 0;
  let maximumHandShift = 0;
  let diapasonPreparations = 0;
  let previous: ArrangementPosition[] = [];
  for (const event of events) {
    if (event.type === "rest") continue;
    const priorHand = positionCentroid(previous);
    const nextHand = positionCentroid(event.positions);
    const handShift = Math.abs(priorHand - nextHand);
    maximumHandShift = Math.max(maximumHandShift, handShift);
    totalMotion += transitionCost(event.positions, previous) + handShift;
    const previousCourses = new Set(previous.map((position) => position.course));
    diapasonPreparations += event.positions.filter(
      (position) => isBassCourse(position) && !previousCourses.has(position.course)
    ).length;
    previous = event.positions;
  }
  return { totalMotion, maximumHandShift, diapasonPreparations };
}

function buildTargetVoiceConstituents(
  score: NormalizedScore,
  principalEvent: Extract<ScoreEvent, { type: "note" }>,
  soundingSourceEvents: Extract<ScoreEvent, { type: "note" }>[],
  choice: VoicingChoice,
  positions: ArrangementPosition[],
  semitones: number,
  plan: ArrangementPlan | undefined,
  classicalGuitar: boolean
): NonNullable<ArrangementEvent["voiceConstituents"]> {
  const plannedParts = plannedActiveVoiceParts(
    plan,
    soundingSourceEvents.map((event) => event.id)
  );
  const orderedPartIds = plannedParts.length
    ? [principalEvent.partId, ...plannedParts.filter((id) => id !== principalEvent.partId)]
    : classicalGuitar
      ? defaultClassicalTwoVoiceParts(score, principalEvent.partId)
      : [
          principalEvent.partId,
          ...Array.from(
            new Set(
              score.events.flatMap((event) =>
                event.type === "note" && event.partId !== principalEvent.partId
                  ? [event.partId]
                  : []
              )
            )
          ),
        ].slice(0, 4);
  const usedCourses = new Set<number>();
  const retainedSources = orderedPartIds.flatMap((partId) => {
    if (partId === principalEvent.partId) return [principalEvent];
    const event = soundingSourceEvents.find(
      (candidate) =>
        candidate.partId === partId &&
        choice.sourceEventIds.includes(candidate.id) &&
        compareRational(candidate.onset, principalEvent.onset) === 0
    );
    return event ? [event] : [];
  });
  const constituents = retainedSources.flatMap((source) => {
    const desired = transposeNote(source.pitch, semitones);
    const desiredMidi = noteToMidi(desired);
    const positionIndex = positions.findIndex((position) => {
      if (usedCourses.has(position.course)) return false;
      return source.id === principalEvent.id
        ? noteToMidi(position.pitch) === desiredMidi
        : noteToMidi(position.pitch) % 12 === desiredMidi % 12;
    });
    if (positionIndex < 0) return [];
    const position = positions[positionIndex]!;
    const pitch = respellAtPhysicalOctave(desired, position.pitch);
    usedCourses.add(position.course);
    const voiceLayer = Math.max(1, orderedPartIds.indexOf(source.partId) + 1);
    return [
      {
        id: `voice-constituent.${source.id}`,
        sourceEventId: source.id,
        voiceId: source.partId,
        role:
          source.id === principalEvent.id
            ? ("principal_voice" as const)
            : ("source_voice" as const),
        pitch,
        position,
        onset: source.onset,
        duration: source.duration,
        voiceLayer,
        stemDirection: source.id === principalEvent.id ? ("up" as const) : ("down" as const),
        writtenPitch: classicalGuitar ? raiseWrittenOctave(pitch) : pitch,
        writtenToSoundingSemitones: classicalGuitar ? -12 : 0,
        tie: source.tie ?? ("none" as const),
      },
    ];
  });
  if (!constituents.some((constituent) => constituent.role === "principal_voice")) {
    throw new Error(`Phrase state lost Principal Voice ${principalEvent.id}`);
  }
  return constituents;
}

function plannedActiveVoiceParts(
  plan: ArrangementPlan | undefined,
  sourceEventIds: string[]
): string[] {
  const active = new Set(sourceEventIds);
  return (plan?.phraseObligations ?? []).flatMap((obligation) =>
    obligation.targetVoices.flatMap((voice) =>
      voice.sourceEventIds.some((id) => active.has(id)) ? [voice.sourcePartId] : []
    )
  );
}

function defaultClassicalTwoVoiceParts(score: NormalizedScore, principalPartId: string): string[] {
  const alternatives = Array.from(
    new Set(
      score.events.flatMap((event) =>
        event.type === "note" && event.partId !== principalPartId ? [event.partId] : []
      )
    )
  ).sort((left, right) => {
    const average = (partId: string) => {
      const notes = score.events.filter(
        (event): event is Extract<ScoreEvent, { type: "note" }> =>
          event.type === "note" && event.partId === partId
      );
      return notes.reduce((sum, event) => sum + noteToMidi(event.pitch), 0) / notes.length;
    };
    return average(left) - average(right) || left.localeCompare(right);
  });
  return [principalPartId, ...alternatives.slice(0, 1)];
}

function hasUnplannedVoiceJump(
  score: NormalizedScore,
  priorEvents: ArrangementEvent[],
  current: NonNullable<ArrangementEvent["voiceConstituents"]>
): boolean {
  return current.some((voice) => {
    if (voice.role === "principal_voice") return false;
    const prior = priorEvents
      .flatMap((event) => event.voiceConstituents ?? [])
      .filter((candidate) => candidate.voiceId === voice.voiceId)
      .at(-1);
    if (!prior) return false;
    const sourcePrior = score.events.find(
      (event): event is Extract<ScoreEvent, { type: "note" }> =>
        event.id === prior.sourceEventId && event.type === "note"
    );
    const sourceCurrent = score.events.find(
      (event): event is Extract<ScoreEvent, { type: "note" }> =>
        event.id === voice.sourceEventId && event.type === "note"
    );
    if (!sourcePrior || !sourceCurrent) return true;
    const sourceMotion = noteToMidi(sourceCurrent.pitch) - noteToMidi(sourcePrior.pitch);
    const targetMotion = noteToMidi(voice.pitch) - noteToMidi(prior.pitch);
    return Math.abs(targetMotion) > Math.max(12, Math.abs(sourceMotion) + 7);
  });
}

function respellAtPhysicalOctave(desired: string, physical: string): string {
  const desiredMatch = desired.match(/^([A-G](?:#|b)?)-?\d+$/);
  const physicalMatch = physical.match(/^([A-G](?:#|b)?)(-?\d+)$/);
  if (!desiredMatch || !physicalMatch) {
    throw new Error(`Cannot preserve canonical spelling ${desired} at physical pitch ${physical}`);
  }
  return `${desiredMatch[1]}${physicalMatch[2]}`;
}

function annotatePhraseFingering(
  positions: ArrangementPosition[],
  eventId: string,
  sustainThroughEventId: string | undefined,
  previous: ArrangementPosition[] = [],
  previousEventId?: string
): ArrangementPosition[] {
  const fretted = positions.filter((position) => position.fret > 0);
  const handPosition = fretted.length ? Math.min(...fretted.map((position) => position.fret)) : 1;
  const fretCounts = new Map<number, number>();
  for (const position of fretted) {
    fretCounts.set(position.fret, (fretCounts.get(position.fret) ?? 0) + 1);
  }
  return positions.map((position) => {
    if (position.fret === 0) return position;
    const barred = (fretCounts.get(position.fret) ?? 0) > 1;
    const leftHandFinger = barred ? 1 : Math.max(1, Math.min(4, position.fret - handPosition + 1));
    const guide = previous.find(
      (candidate) =>
        candidate.course === position.course && candidate.leftHandFinger === leftHandFinger
    );
    return {
      ...position,
      leftHandFinger,
      handPosition,
      ...(barred ? { barreId: `barre.${eventId}.${position.fret}` } : {}),
      ...(guide && previousEventId ? { guideFromPreviousEventId: previousEventId } : {}),
      ...(sustainThroughEventId ? { sustainThroughEventId } : {}),
    };
  });
}

function buildPhraseTransition(
  state: PhraseState,
  toEventId: string,
  principalTo: ArrangementPosition,
  positions: ArrangementPosition[],
  handPositionTo: number,
  technique: string,
  profileId: string,
  scaleLengthMillimeters: number | undefined,
  styleBriseApplied: boolean,
  activeVoiceDurations: Array<{ voiceId: string; duration: Rational }>,
  baroqueGuitarPunteadoPolicy?: BaroqueGuitarPunteadoPolicy
): PhraseSearchEvidence["transitions"][number] {
  const previousCourses = new Set(state.occupiedCourses);
  const nextCourses = new Set(positions.map((position) => position.course));
  const fretDisplacement = state.principalPosition
    ? Math.abs(state.principalPosition.fret - principalTo.fret)
    : principalTo.fret;
  const courseDisplacement = state.principalPosition
    ? Math.abs(state.principalPosition.course - principalTo.course)
    : 0;
  const diapasonCourses = positions
    .filter(isBassCourse)
    .map((position) => position.course)
    .sort((left, right) => left - right);
  const priorDiapasons = state.positions
    .filter((position) => position.quality === "diapason")
    .map((position) => position.course);
  const stoppedCourseFretDelta = positions
    .filter((position) => position.quality !== "diapason")
    .reduce((maximum, position) => {
      const prior = state.positions.find(
        (candidate) => candidate.course === position.course && candidate.quality !== "diapason"
      );
      return Math.max(maximum, prior ? Math.abs(prior.fret - position.fret) : position.fret);
    }, 0);
  const stoppedCourseReachMillimeters =
    profileId === "baroque-lute-13"
      ? Math.max(
          0,
          ...positions
            .filter((position) => position.quality !== "diapason" && position.fret > 0)
            .flatMap((left) =>
              positions
                .filter((right) => right.quality !== "diapason" && right.fret > 0)
                .map((right) => {
                  const scaleLength = scaleLengthMillimeters ?? 690;
                  const fretPosition = (fret: number) => scaleLength * (1 - 2 ** (-fret / 12));
                  return Math.abs(fretPosition(left.fret) - fretPosition(right.fret));
                })
            )
        )
      : undefined;
  return {
    fromEventId: state.events.at(-1)?.id,
    toEventId,
    principalFrom: state.principalPosition
      ? { course: state.principalPosition.course, fret: state.principalPosition.fret }
      : undefined,
    principalTo: { course: principalTo.course, fret: principalTo.fret },
    fretDisplacement,
    courseDisplacement,
    handPositionFrom: state.handPosition,
    handPositionTo,
    handPositionDelta:
      state.handPosition === undefined
        ? handPositionTo
        : Math.abs(state.handPosition - handPositionTo),
    retainedCourses: [...nextCourses].filter((course) => previousCourses.has(course)).sort(),
    introducedCourses: [...nextCourses].filter((course) => !previousCourses.has(course)).sort(),
    releasedCourses: [...previousCourses].filter((course) => !nextCourses.has(course)).sort(),
    heldPitchCount: state.heldNotes.length,
    barreChanged:
      state.barreFrets.join(",") !==
      Array.from(
        new Set(positions.filter((position) => position.barreId).map((position) => position.fret))
      ).join(","),
    technique,
    violentCrossNeckJump: state.principalPosition
      ? isViolentCrossNeckJump(state.principalPosition, principalTo)
      : false,
    ...(profileId === "baroque-guitar-5"
      ? (() => {
          const gesture = planBaroqueGuitarGesture(
            positions,
            positions.flatMap((position) => [position.pitch]),
            baroqueGuitarPunteadoPolicy
          );
          return gesture
            ? {
                attackCourses: gesture.attackCourses,
                contiguousAttack: gesture.contiguousAttack,
                rightHandFingerCount: gesture.rightHandFingers.length,
                ...(gesture.alfabeto ? { alfabetoSymbol: gesture.alfabeto.symbol } : {}),
              }
            : {};
        })()
      : {}),
    ...(profileId === "baroque-lute-13"
      ? {
          stoppedCourseFretDelta,
          stoppedCourseReachMillimeters,
          diapasonCourses,
          preparedBassCourses: diapasonCourses.filter(
            (course) => !state.occupiedCourses.includes(course)
          ),
          resonatingBassCourses: priorDiapasons.filter((course) => nextCourses.has(course)),
          dampingRequiredCourses: priorDiapasons.filter((course) => !nextCourses.has(course)),
          rightHandBassAccessCount: diapasonCourses.length,
          styleBriseApplied,
        }
      : {}),
    ...(profileId === "classical-guitar-6"
      ? {
          activeVoiceDurations,
          guideFingerCount: positions.filter((position) => position.guideFromPreviousEventId)
            .length,
          sustainedPositionCount: positions.filter((position) => position.sustainThroughEventId)
            .length,
        }
      : {}),
  };
}

function phraseChoiceCost(
  choice: VoicingChoice,
  transition: PhraseSearchEvidence["transitions"][number],
  strategy: "source-coverage" | "economical-fingering",
  previousPositions: ArrangementPosition[]
): number {
  const fullPositionMotion = transitionCost(choice.positions, previousPositions);
  const movement =
    fullPositionMotion +
    transition.fretDisplacement +
    transition.courseDisplacement * 0.75 +
    transition.handPositionDelta * 1.5 +
    (transition.barreChanged ? 0.5 : 0);
  const idiomReward = transition.technique === "alfabeto" ? 20 : 0;
  return strategy === "source-coverage"
    ? movement +
        (1 - choice.sourcePitchClassCoverage) * 12 -
        choice.openStringCount * 0.25 -
        idiomReward
    : movement +
        choice.averageFret * 0.2 +
        (1 - choice.sourcePitchClassCoverage) * 0.5 +
        choice.positions.length * 0.75 -
        idiomReward;
}

function positionCentroid(positions: ArrangementPosition[]): number {
  const fretted = positions.filter((position) => position.fret > 0);
  return fretted.length === 0
    ? 0
    : fretted.reduce((sum, position) => sum + position.fret, 0) / fretted.length;
}

function fingerOccupationIsPossible(
  occupied: Array<{ finger: number; fret: number; course: number }>
): boolean {
  const fretByFinger = new Map<number, number>();
  for (const item of occupied) {
    const fret = fretByFinger.get(item.finger);
    if (fret !== undefined && fret !== item.fret) return false;
    fretByFinger.set(item.finger, item.fret);
  }
  return true;
}

function isBassCourse(position: ArrangementPosition): boolean {
  return position.quality === "diapason" || position.quality === "fretted_diapason";
}

function bassStops(choice: VoicingChoice): number {
  return choice.positions.filter((position) => position.quality === "fretted_diapason").length;
}

// Required voices and feasible grips have already been checked. Compare
// stopped basses before motion, without banning a necessary chromatic stop.
function comparePhraseStates(left: PhraseState, right: PhraseState): number {
  return (
    left.bassStops - right.bassStops ||
    left.registerDisplacement - right.registerDisplacement ||
    left.cost - right.cost ||
    phraseStateKey(left).localeCompare(phraseStateKey(right))
  );
}

function deduplicatePhraseStates(states: PhraseState[]): PhraseState[] {
  const byKey = new Map<string, PhraseState>();
  for (const state of states) {
    const key = phraseStateKey(state);
    const prior = byKey.get(key);
    if (!prior || comparePhraseStates(state, prior) < 0) byKey.set(key, state);
  }
  return [...byKey.values()];
}

function phraseStateKey(state: PhraseState): string {
  return [
    state.positions
      .map((position) => `${position.course}:${position.fret}`)
      .sort()
      .join("|"),
    state.occupiedFingers
      .map((item) => `${item.finger}:${item.fret}:${item.course}`)
      .sort()
      .join("|"),
    state.barreFrets.join(","),
    state.heldNotes.join(","),
    state.technique,
  ].join(";");
}

function selectBaroqueGuitarTechnique(
  brief: PerformanceBrief | undefined,
  instance: NonNullable<ReturnType<InstrumentModel["exactInstance"]>>
): string {
  const allowed =
    brief?.techniqueContext.status === "specified" ? brief.techniqueContext.allowed : [];
  const avoided =
    brief?.techniqueContext.status === "specified" ? brief.techniqueContext.avoided : [];
  const applicable = instance.techniqueApplicability.filter(
    (claim) => claim.status === "applicable"
  );
  const preferred = allowed.find(
    (technique) =>
      !avoided.includes(technique) && applicable.some((claim) => claim.technique === technique)
  );
  if (preferred) return preferred;
  if (!avoided.includes("punteado") && applicable.some((claim) => claim.technique === "punteado")) {
    return "punteado";
  }
  return "technique_unspecified";
}

export function styleBriseAuthorization(
  plan: ArrangementPlan | undefined,
  analysis: AnalysisRecord
): NonNullable<PhraseSearchEvidence["luteTechniqueEvidence"]>["styleBrise"] {
  assertAuthorityPathRuntime("authority.ranker.plucked-string-arrangement", "production");
  const planDecisions = (plan?.decisions ?? []).filter((decision) =>
    `${decision.dimension} ${decision.selectedValue}`.toLowerCase().match(/style[_ -]?bris/)
  );
  const historicalClaims = analysis.claims.filter(
    (claim) =>
      `${claim.kind} ${claim.statement}`.toLowerCase().match(/style[_ -]?bris/) &&
      claim.evidence?.some((evidence) => evidence.kind === "historical_profile")
  );
  const supportedPairs = planDecisions.flatMap((decision) =>
    historicalClaims
      .filter((claim) => styleContextsOverlap(decision, claim))
      .map((claim) => ({ decisionId: decision.id, claimId: claim.id }))
  );
  const planDecisionIds = [...new Set(supportedPairs.map((pair) => pair.decisionId))];
  const historicalClaimIds = [...new Set(supportedPairs.map((pair) => pair.claimId))];
  const applied = planDecisionIds.length > 0 && historicalClaimIds.length > 0;
  return {
    status: applied ? "applied" : "not_applied",
    planDecisionIds,
    historicalClaimIds,
    rationale: applied
      ? "Style brisé is authorized by both an exact Plan Decision and historical-profile evidence for this scope."
      : "Style brisé is not applied without both an exact Plan Decision and historical-profile evidence for this scope.",
  };
}

function styleContextsOverlap(
  decision: ArrangementPlan["decisions"][number],
  claim: AnalysisRecord["claims"][number]
): boolean {
  if (!claim.scope) return true;
  const decisionEvents = new Set(decision.scope.eventIds);
  const decisionMeasures = new Set(decision.scope.measureIds);
  if (decisionEvents.size === 0 && decisionMeasures.size === 0) return true;
  return (
    claim.scope.eventIds.some((id) => decisionEvents.has(id)) ||
    claim.scope.measureIds.some((id) => decisionMeasures.has(id))
  );
}

function buildCandidateEvents(
  score: NormalizedScore,
  principalEvents: Array<
    Extract<ScoreEvent, { type: "note" }> | Extract<ScoreEvent, { type: "rest" }>
  >,
  model: InstrumentModel,
  semitones: number,
  strategy: "source-coverage" | "economical-fingering"
): ArrangementEvent[] {
  const result: ArrangementEvent[] = [];
  let previousPositions: VoicingChoice["positions"] = [];
  let previousSoundingEventId: string | undefined;

  for (const [index, sourceEvent] of principalEvents.entries()) {
    if (sourceEvent.type === "rest") {
      result.push({
        id: `arrangement-event.${strategy}.${index + 1}`,
        type: "rest",
        measureId: sourceEvent.measureId,
        onset: sourceEvent.onset,
        duration: sourceEvent.duration,
        pitches: [],
        positions: [],
        sourceEventIds: [sourceEvent.id],
      });
      previousPositions = [];
      previousSoundingEventId = undefined;
      continue;
    }

    const melodyPitch = transposeNote(sourceEvent.pitch, semitones);
    const soundingSourceEvents = sourceEventsAt(score, sourceEvent.measureId, sourceEvent.onset);
    const enumerated = enumerateVoicings(
      melodyPitch,
      soundingSourceEvents,
      model,
      semitones,
      sourceEvent.id
    );
    const choices =
      model.exactInstance()?.profileId === "classical-guitar-6"
        ? enumerated.filter(classicalGuitarFingeringFeasible)
        : enumerated;
    const ranked = choices.sort((left, right) =>
      strategy === "source-coverage"
        ? right.sourcePitchClassCoverage - left.sourcePitchClassCoverage ||
          bassStops(left) - bassStops(right) ||
          right.openStringCount - left.openStringCount ||
          left.averageFret - right.averageFret
        : bassStops(left) - bassStops(right) ||
          transitionCost(left.positions, previousPositions) -
            transitionCost(right.positions, previousPositions) ||
          right.sourcePitchClassCoverage - left.sourcePitchClassCoverage
    );
    const choice = ranked[0];
    if (!choice) throw new Error(`No playable voicing for Principal Voice event ${sourceEvent.id}`);
    const eventId = `arrangement-event.${strategy}.${index + 1}`;
    const positions =
      model.exactInstance()?.profileId === "classical-guitar-6"
        ? annotateClassicalGuitarFingering(
            choice.positions,
            previousPositions,
            eventId,
            previousSoundingEventId,
            sourceEvent.tie === "start" ? `arrangement-event.${strategy}.${index + 2}` : undefined
          )
        : choice.positions;
    const arranged: ArrangementEvent = {
      id: eventId,
      type: choice.pitches.length > 1 ? "chord" : "note",
      measureId: sourceEvent.measureId,
      onset: sourceEvent.onset,
      duration: sourceEvent.duration,
      pitches: choice.pitches,
      positions,
      sourceEventIds: Array.from(new Set([sourceEvent.id, ...choice.sourceEventIds])),
      principalVoiceSourceEventId: sourceEvent.id,
      ...(model.exactInstance()?.profileId === "classical-guitar-6"
        ? {
            notationSemantics: {
              voiceId: sourceEvent.partId,
              voiceLayer: 1,
              stemDirection: "up" as const,
              writtenPitches: choice.pitches.map(raiseWrittenOctave),
              soundingPitches: choice.pitches,
              writtenToSoundingSemitones: -12,
              duration: sourceEvent.duration,
              tie: sourceEvent.tie ?? ("none" as const),
            },
          }
        : {}),
    };
    result.push(arranged);
    previousPositions = positions;
    previousSoundingEventId = eventId;
  }

  return result;
}

function annotateClassicalGuitarFingering(
  positions: ArrangementPosition[],
  previous: ArrangementPosition[],
  eventId: string,
  previousEventId: string | undefined,
  sustainThroughEventId: string | undefined
): ArrangementPosition[] {
  const fretted = positions.filter((position) => position.fret > 0);
  const handPosition = fretted.length ? Math.min(...fretted.map((position) => position.fret)) : 1;
  const fretCounts = new Map<number, number>();
  for (const position of fretted) {
    fretCounts.set(position.fret, (fretCounts.get(position.fret) ?? 0) + 1);
  }
  return positions.map((position) => {
    if (position.fret === 0) {
      return sustainThroughEventId ? { ...position, sustainThroughEventId } : position;
    }
    const barred = (fretCounts.get(position.fret) ?? 0) > 1;
    const leftHandFinger = barred ? 1 : Math.max(1, Math.min(4, position.fret - handPosition + 1));
    const prior = previous.find(
      (candidate) =>
        candidate.course === position.course && candidate.leftHandFinger === leftHandFinger
    );
    return {
      ...position,
      leftHandFinger,
      handPosition,
      ...(barred ? { barreId: `barre.${eventId}.${position.fret}` } : {}),
      ...(prior && previousEventId ? { guideFromPreviousEventId: previousEventId } : {}),
      ...(sustainThroughEventId ? { sustainThroughEventId } : {}),
    };
  });
}

function classicalGuitarFingeringFeasible(choice: VoicingChoice): boolean {
  const annotated = annotateClassicalGuitarFingering(
    choice.positions,
    [],
    "event.feasibility",
    undefined,
    undefined
  );
  const occupied = new Map<number, number>();
  for (const position of annotated) {
    if (!position.leftHandFinger) continue;
    const priorFret = occupied.get(position.leftHandFinger);
    if (priorFret !== undefined && priorFret !== position.fret) return false;
    occupied.set(position.leftHandFinger, position.fret);
  }
  return true;
}

function enumerateVoicings(
  melodyPitch: string,
  sourceEvents: Extract<ScoreEvent, { type: "note" }>[],
  model: InstrumentModel,
  semitones: number,
  principalSourceEventId: string,
  preserveSourceVoiceIdentity = false
): VoicingChoice[] {
  const melodyMidi = noteToMidi(melodyPitch);
  const melodyPositions = principalPositions(model, melodyPitch);
  const sourceByPitchClass = new Map<number, Array<Extract<ScoreEvent, { type: "note" }>>>();
  for (const event of sourceEvents) {
    if (event.id === principalSourceEventId) continue;
    const pitchClass = noteToMidi(transposeNote(event.pitch, semitones)) % 12;
    if (!preserveSourceVoiceIdentity && pitchClass === melodyMidi % 12) continue;
    const key = preserveSourceVoiceIdentity
      ? noteToMidi(transposeNote(event.pitch, semitones)) * 10_000 + sourceEvents.indexOf(event)
      : pitchClass;
    sourceByPitchClass.set(key, [...(sourceByPitchClass.get(key) ?? []), event]);
  }
  const accompanimentOptions = [...sourceByPitchClass.entries()].map(([key, events]) => {
    const pitchClass = preserveSourceVoiceIdentity
      ? noteToMidi(transposeNote(events[0]!.pitch, semitones)) % 12
      : key;
    return {
      events,
      positions: playablePitchClassPositions(pitchClass, melodyMidi, model),
    };
  });
  const totalSourceVoices = accompanimentOptions.filter(
    (option) => option.positions.length > 0
  ).length;
  const results: VoicingChoice[] = [];

  for (const melodyPosition of melodyPositions) {
    const base = [{ ...melodyPosition, pitch: melodyPitch }];
    enumerateAccompaniment(0, accompanimentOptions, base, [], []);
  }

  function enumerateAccompaniment(
    optionIndex: number,
    options: typeof accompanimentOptions,
    positions: VoicingChoice["positions"],
    pitches: string[],
    sourceIds: string[]
  ): void {
    if (optionIndex >= options.length || positions.length >= 4) {
      if (!model.isPlayable(positions).ok) return;
      const soundedPitches = positions.flatMap((position) =>
        model.soundingPitches(position.course, position.fret)
      );
      if (!soundedPitches.some((pitch) => noteToMidi(pitch) === melodyMidi)) return;
      let melodySpellingRetained = false;
      const physicalPitches = soundedPitches.map((pitch) => {
        if (!melodySpellingRetained && noteToMidi(pitch) === melodyMidi) {
          melodySpellingRetained = true;
          return melodyPitch;
        }
        return pitch;
      });
      if (physicalPitches.some((pitch) => noteToMidi(pitch) > melodyMidi)) return;
      results.push({
        pitches: physicalPitches,
        positions,
        sourceEventIds: sourceIds,
        sourcePitchClassCoverage:
          totalSourceVoices === 0 ? 1 : new Set(sourceIds).size / totalSourceVoices,
        averageFret: positions.reduce((sum, position) => sum + position.fret, 0) / positions.length,
        openStringCount: positions.filter((position) => position.fret === 0).length,
      });
      return;
    }

    enumerateAccompaniment(optionIndex + 1, options, positions, pitches, sourceIds);
    const option = options[optionIndex]!;
    for (const position of option.positions) {
      if (positions.some((existing) => existing.course === position.course)) continue;
      enumerateAccompaniment(
        optionIndex + 1,
        options,
        [...positions, position],
        [...pitches, position.pitch],
        [...sourceIds, ...option.events.map((event) => event.id)]
      );
    }
  }

  return deduplicateVoicings(results);
}

function principalPositions(model: InstrumentModel, pitch: string) {
  const midi = noteToMidi(pitch);
  return model.positionsForPitch(pitch).filter((position) => {
    const sounded = model.soundingPitches(position.course, position.fret).map(noteToMidi);
    return sounded.includes(midi) && Math.max(...sounded) <= midi;
  });
}

function playablePitchClassPositions(
  pitchClass: number,
  melodyMidi: number,
  model: InstrumentModel
): VoicingChoice["positions"] {
  const positions: VoicingChoice["positions"] = [];
  for (let midi = noteToMidi(model.soundingRange().lowest); midi <= melodyMidi; midi += 1) {
    if (midi % 12 !== pitchClass) continue;
    const pitch = midiToNote(midi);
    for (const position of model.positionsForPitch(pitch)) positions.push({ ...position, pitch });
  }
  return positions;
}

function sourceEventsAt(
  score: NormalizedScore,
  measureId: string,
  onset: Rational
): Extract<ScoreEvent, { type: "note" }>[] {
  return score.events.flatMap((event) => {
    if (event.type !== "note" || event.measureId !== measureId) return [];
    const eventEnd = addRational(event.onset, event.duration);
    return compareRational(event.onset, onset) <= 0 && compareRational(onset, eventEnd) < 0
      ? [event]
      : [];
  });
}

function candidateMetrics(events: ArrangementEvent[]): ArrangementCandidate["metrics"] {
  const sounding = events.filter((event) => event.positions.length > 0);
  const positions = sounding.flatMap((event) => event.positions);
  const coveredSources = new Set(sounding.flatMap((event) => event.sourceEventIds));
  const harmonySources = sounding.reduce(
    (total, event) => total + Math.max(0, event.sourceEventIds.length - 1),
    0
  );
  return {
    sourcePitchClassCoverage:
      harmonySources === 0
        ? 1
        : Math.min(1, (coveredSources.size - sounding.length) / harmonySources),
    averageFret:
      positions.length === 0
        ? 0
        : positions.reduce((sum, position) => sum + position.fret, 0) / positions.length,
    openStringCount: positions.filter((position) => position.fret === 0).length,
  };
}

function deduplicateVoicings(choices: VoicingChoice[]): VoicingChoice[] {
  const seen = new Set<string>();
  return choices.filter((choice) => {
    const key =
      choice.positions
        .slice()
        .sort((left, right) => left.course - right.course)
        .map((position) => `${position.course}:${position.fret}`)
        .join("|") + `;${choice.sourceEventIds.slice().sort().join(",")}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function transitionCost(
  positions: VoicingChoice["positions"],
  previous: VoicingChoice["positions"]
): number {
  if (previous.length === 0) return positions.reduce((sum, position) => sum + position.fret, 0);
  return positions.reduce((sum, position) => {
    const sameCourse = previous.find((candidate) => candidate.course === position.course);
    return sum + (sameCourse ? Math.abs(sameCourse.fret - position.fret) : position.fret + 1);
  }, 0);
}

function transposeKey(key: string | undefined, semitones: number): string | undefined {
  if (!key) return undefined;
  const match = key.match(/^([A-G](?:#|b)?)\s+(major|minor)$/);
  if (!match) return key;
  const tonic = transposeNote(`${match[1]}4`, semitones).replace(/-?\d+$/, "");
  return `${tonic} ${match[2]}`;
}

function raiseWrittenOctave(pitch: string): string {
  const match = pitch.match(/^([A-G](?:#|b)?)(-?\d+)$/);
  if (!match) throw new Error(`Invalid canonical pitch spelling: ${pitch}`);
  return `${match[1]}${Number(match[2]) + 1}`;
}
