/**
 * Engrave Codegen Engine — Core Pipeline
 *
 * Takes validated EngraveParams, runs a multi-step pipeline (resolve instrument →
 * validate events → resolve pitches → build LyTree → serialize), and produces
 * complete LilyPond source. This is the heart of the engrave tool.
 *
 * Design principles:
 * - Absolute pitches only (no \relative)
 * - Deterministic: same input → same output
 * - Validate before emitting
 */

import type {
  AlfabetoChordEvent,
  AlfabetoEvent,
  ChordEvent,
  EngraveBar,
  EngraveParams,
  EngraveResult,
  EngraveMusicEvent,
  Melody,
  PitchNote,
  PositionNote,
  RestEvent,
} from "../../lib/engrave-schema.js";
import { assertAuthorityPathRuntime } from "../../lib/authority-path-runtime.js";
import {
  type InstrumentLyVars,
  type EngraveTemplateId,
  getInstrumentLyVars,
  validateTemplateId,
} from "../../lib/instrument-registry.js";
import { weissWeights } from "../../lib/weiss-weights.js";
import { planLuteFingering, FingeringError } from "../../lib/lute-phrase.js";
import { applyLuteMarks } from "./lute-marks.js";
import type { Voicing } from "../../types.js";
import { InstrumentModel } from "../../lib/instrument-model.js";
import { baroqueLuteInstanceForDigest } from "../../lib/instrument-instance.js";
import {
  escapeLilyPondString,
  type LyFile,
  type LyIndicator,
  type LyLeaf,
  lyChord,
  lyNote,
  lyRest,
  lyScore,
  serializeFile,
} from "../../lib/ly-tree.js";
import {
  alfabetoLookup,
  type AlfabetoMatch,
  type ReviewRequiredAlfabetoLookupResult,
} from "../../lib/alfabeto/index.js";
import { parseTimeSignature, validateKeySignature } from "../../lib/music-utils.js";
import { loadProfile } from "../profiles.js";
import { parsePitch, scientificToLilyPond } from "../../lib/pitch.js";
import {
  buildLeadingIndicators,
  dispatchTemplate,
  eventIdentityIndicators,
  tupletIndicators,
} from "./template-strategies.js";
export { buildTabStaffWithBlock, eventsToRhythmLeaves } from "./template-strategies.js";

// === Error types ===

export class EngraveValidationError extends Error {
  constructor(
    message: string,
    public readonly details: ValidationDetail[]
  ) {
    super(message);
    this.name = "EngraveValidationError";
  }
}

export type ValidationDetail = {
  bar: number; // 1-based (0 for global/structural errors)
  event?: number; // 1-based within bar
  field?: string;
  status?: "review_required";
  code?: string;
  artifactId?: string;
  message: string;
};

class AlfabetoReviewRequiredError extends Error {
  readonly status = "review_required" as const;

  constructor(readonly result: ReviewRequiredAlfabetoLookupResult) {
    super(`review_required: ${result.reviewRequired.message}`);
    this.name = "AlfabetoReviewRequiredError";
  }
}

// === Duration validation ===

const DURATION_PATTERN = /^(1|2|4|8|16|32|64|128|256)(\.{0,3})(?:\*[1-9]\d*\/[1-9]\d*)?$/;

function isValidDuration(duration: string): boolean {
  return DURATION_PATTERN.test(duration);
}

// === Step 1: Instrument resolution ===

export type ResolvedInstrument = {
  vars: InstrumentLyVars;
  model: InstrumentModel;
  templateId: EngraveTemplateId;
};

export function resolveInstrument(params: EngraveParams): ResolvedInstrument {
  const vars = getInstrumentLyVars(params.instrument);

  validateTemplateId(params.template);
  const templateId = params.template as EngraveTemplateId;

  const model = loadInstrumentModel(params);
  if (params.diapason_scheme !== undefined) {
    try {
      model.setDiapasonScheme(params.diapason_scheme);
    } catch (error) {
      throw new EngraveValidationError(error instanceof Error ? error.message : String(error), [
        { bar: 0, field: "diapason_scheme", message: String(error) },
      ]);
    }
  }

  // Template-specific validation
  if (templateId === "voice-and-tab") {
    if (!params.melody) {
      throw new EngraveValidationError(
        'Template "voice-and-tab" requires a melody parameter with vocal bars.',
        [{ bar: 0, message: "Missing melody parameter for voice-and-tab template" }]
      );
    }

    if (params.melody.bars.length !== params.bars.length) {
      throw new EngraveValidationError(
        `Melody bar count (${params.melody.bars.length}) must match tab bar count (${params.bars.length}).`,
        [
          {
            bar: 0,
            message: `melody has ${params.melody.bars.length} bars but tab has ${params.bars.length} bars`,
          },
        ]
      );
    }
  }

  return { vars, model, templateId };
}

function loadInstrumentModel(params: EngraveParams): InstrumentModel {
  const profile = loadProfile(params.instrument);
  if (params.instrument === "baroque-lute-13" && params.instrument_instance_digest) {
    try {
      const instance = baroqueLuteInstanceForDigest(
        params.instrument_configuration ?? params.diapason_scheme ?? "d_minor",
        params.instrument_instance_digest
      );
      return InstrumentModel.fromProfile(profile, instance);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new EngraveValidationError(message, [
        { bar: 0, field: "instrument_instance_digest", message },
      ]);
    }
  }
  return InstrumentModel.fromProfile(profile);
}

// === Step 2: Event validation ===

/**
 * Validate all tab bar events. Also validates global and per-bar time/key signatures.
 */
export function validateEvents(
  bars: EngraveBar[],
  model: InstrumentModel,
  params: EngraveParams
): { warnings: string[]; voicings: Voicing[][] } {
  const voicings: Voicing[][] = [];
  const lute = params.instrument === "baroque-lute-13";
  const errors: ValidationDetail[] = [];
  const warnings: string[] = [];
  const maxStretch = model.maxStretch();

  if (!lute && (params.course_13_sign !== undefined || params.lute_layers !== undefined)) {
    errors.push({ bar: 0, message: "Lute print options require baroque-lute-13." });
  }

  if (!lute && params.placement !== undefined) {
    errors.push({
      bar: 0,
      field: "placement",
      message: "Placement styles are supported on baroque-lute-13 only.",
    });
  }

  if (!lute && params.fingering !== undefined) {
    errors.push({
      bar: 0,
      field: "fingering",
      message: "Hand fingering is supported on baroque-lute-13 only.",
    });
  }

  // Validate global time signature
  if (params.time) {
    try {
      parseTimeSignature(params.time);
    } catch (e) {
      errors.push({
        bar: 0,
        field: "time",
        message: `Invalid global time signature: ${(e as Error).message}`,
      });
    }
  }

  // Validate global key signature
  if (params.key) {
    try {
      validateKeySignature(params.key.tonic, params.key.mode);
    } catch (e) {
      errors.push({
        bar: 0,
        field: "key",
        message: `Invalid global key signature: ${(e as Error).message}`,
      });
    }
  }

  // Validate pickup duration
  if (params.pickup && !isValidDuration(params.pickup)) {
    errors.push({
      bar: 0,
      field: "pickup",
      message: `Invalid pickup duration "${params.pickup}"`,
    });
  }

  for (let barIdx = 0; barIdx < bars.length; barIdx++) {
    const bar = bars[barIdx];
    const barNum = barIdx + 1;

    // Validate per-bar time override
    if (bar.time) {
      try {
        parseTimeSignature(bar.time);
      } catch (e) {
        errors.push({
          bar: barNum,
          field: "time",
          message: `Invalid time signature: ${(e as Error).message}`,
        });
      }
    }

    // Validate per-bar key override
    if (bar.key) {
      try {
        validateKeySignature(bar.key.tonic, bar.key.mode);
      } catch (e) {
        errors.push({
          bar: barNum,
          field: "key",
          message: `Invalid key signature: ${(e as Error).message}`,
        });
      }
    }

    for (let evIdx = 0; evIdx < bar.events.length; evIdx++) {
      const event = bar.events[evIdx];
      const evNum = evIdx + 1;

      const options: Voicing[] = [];
      if (lute) voicings.push(options);
      // Duration validation (applies to all event types)
      if (!isValidDuration(event.duration)) {
        errors.push({
          bar: barNum,
          event: evNum,
          field: "duration",
          message: `Invalid duration "${event.duration}". Expected: 1, 2, 4, 8, 16, 32, or 64, optionally followed by dots (e.g. "4.", "8..")`,
        });
      }

      if (event.type === "note" || event.type === "chord") {
        const before = errors.length;
        const members = event.type === "note" ? [event] : event.positions;
        if (
          !lute &&
          (members.some((n) => n.left || n.right || n.role) ||
            (event.type === "chord" ? event.attack : event.left_slur))
        ) {
          errors.push({
            bar: barNum,
            event: evNum,
            field: "fingering",
            message: "Hand fingering is supported on baroque-lute-13 only.",
          });
        }
        const choices = members.map((pos) => {
          if (pos.input === "pitch") {
            return validatePitchEntry(pos.pitch, model, barNum, evNum, errors);
          }
          validatePositionEntry(pos.course, pos.fret, model, barNum, evNum, errors);
          return errors.length === before ? [model.tabPosition(pos.course, pos.fret)] : [];
        });
        if (errors.length !== before) continue;

        // Keep over-stretched shapes available for the existing engraving warning.
        const shapes = model.voicingsForPositions(choices, Infinity);
        if (!shapes.length) {
          errors.push({
            bar: barNum,
            event: evNum,
            field: "positions",
            message: "The simultaneous notes cannot be assigned to distinct courses",
          });
          continue;
        }
        const selected =
          shapes.find((shape) => shape.stretch <= maxStretch) ??
          shapes.reduce((a, b) => (a.stretch <= b.stretch ? a : b));
        if (selected.stretch > maxStretch) {
          warnings.push(
            `Bar ${barNum}, event ${evNum}: chord fret span ${selected.stretch} exceeds comfortable stretch of ${maxStretch} frets`
          );
        }
        if (lute) {
          for (const shape of shapes) {
            if (shape.stretch <= Math.max(maxStretch, selected.stretch)) options.push(shape);
          }
        }
      } else if (event.type === "alfabeto" || event.type === "alfabeto_chord") {
        validateAlfabetoEvent(event, model, params.instrument, barNum, evNum, errors);
      }
      // Rests: only duration validation (already done above)
    }
  }

  if (errors.length > 0) {
    const summary = errors
      .slice(0, 5)
      .map((e) => `Bar ${e.bar}${e.event ? `, event ${e.event}` : ""}: ${e.message}`)
      .join("; ");
    throw new EngraveValidationError(`Validation failed: ${summary}`, errors);
  }

  return { warnings, voicings };
}

/**
 * Validate melody events (pitches and durations). Called for voice-and-tab template.
 */
export function validateMelody(melody: Melody): void {
  const errors: ValidationDetail[] = [];

  for (let barIdx = 0; barIdx < melody.bars.length; barIdx++) {
    const bar = melody.bars[barIdx];
    const barNum = barIdx + 1;

    for (let evIdx = 0; evIdx < bar.events.length; evIdx++) {
      const event = bar.events[evIdx];
      const evNum = evIdx + 1;

      if (!isValidDuration(event.duration)) {
        errors.push({
          bar: barNum,
          event: evNum,
          field: "melody.duration",
          message: `Invalid melody duration "${event.duration}"`,
        });
      }

      if (event.type === "note") {
        try {
          parsePitch(event.pitch);
        } catch {
          errors.push({
            bar: barNum,
            event: evNum,
            field: "melody.pitch",
            message: `Invalid melody pitch "${event.pitch}". Expected scientific notation like "C4", "Eb3", "F#5"`,
          });
        }
      }
    }
  }

  if (errors.length > 0) {
    const summary = errors
      .slice(0, 5)
      .map((e) => `Melody bar ${e.bar}, event ${e.event}: ${e.message}`)
      .join("; ");
    throw new EngraveValidationError(`Melody validation failed: ${summary}`, errors);
  }
}

function validatePositionEntry(
  course: number,
  fret: number,
  model: InstrumentModel,
  barNum: number,
  evNum: number,
  errors: ValidationDetail[]
): void {
  const courseCount = model.courseCount();

  if (course < 1 || course > courseCount) {
    errors.push({
      bar: barNum,
      event: evNum,
      field: "course",
      message: `Course ${course} out of range [1, ${courseCount}]`,
    });
    return;
  }

  const maxFrets = model.maxFrets();

  if (fret < 0 || fret > maxFrets) {
    errors.push({
      bar: barNum,
      event: evNum,
      field: "fret",
      message: `Fret ${fret} out of range [0, ${maxFrets}]`,
    });
    return;
  }

  if (!model.isFretted(course) && fret !== 0) {
    errors.push({
      bar: barNum,
      event: evNum,
      field: "fret",
      message: `Course ${course} is a diapason (open string only) — fret must be 0, got ${fret}`,
    });
  }
}

function validatePitchEntry(
  pitch: string,
  model: InstrumentModel,
  barNum: number,
  evNum: number,
  errors: ValidationDetail[]
) {
  try {
    parsePitch(pitch);
    const choices = model.positionsForPitch(pitch);
    if (!choices.length) {
      errors.push({
        bar: barNum,
        event: evNum,
        field: "pitch",
        message: `No playable position for ${pitch} in the selected tuning`,
      });
    }
    return choices;
  } catch {
    errors.push({
      bar: barNum,
      event: evNum,
      field: "pitch",
      message: `Invalid pitch "${pitch}". Expected scientific notation like "C4", "Eb3", "F#5"`,
    });
    return [];
  }
}

function validateAlfabetoEvent(
  event: AnyAlfabetoEvent,
  model: InstrumentModel,
  instrumentId: string,
  barNum: number,
  evNum: number,
  errors: ValidationDetail[]
): void {
  if (
    instrumentId !== "baroque-guitar-5" ||
    model.courseCount() !== 5 ||
    model.frettedCourseCount() !== 5
  ) {
    errors.push({
      bar: barNum,
      event: evNum,
      field: "alfabeto",
      message: "Alfabeto events require a 5-course fully fretted instrument (baroque-guitar-5)",
    });
    return;
  }

  try {
    const match = selectAlfabetoMatch(event);

    if (!match) {
      errors.push({
        bar: barNum,
        event: evNum,
        field: "alfabeto",
        message: describeMissingAlfabetoMatch(event),
      });
      return;
    }

    for (const position of match.positions) {
      validatePositionEntry(position.course, position.fret, model, barNum, evNum, errors);
    }
  } catch (error) {
    if (error instanceof AlfabetoReviewRequiredError) {
      errors.push({
        bar: barNum,
        event: evNum,
        field: "alfabeto",
        status: "review_required",
        code: error.result.reviewRequired.code,
        artifactId: error.result.reviewRequired.artifactId,
        message: `review_required: ${error.result.reviewRequired.message}`,
      });
      return;
    }

    errors.push({
      bar: barNum,
      event: evNum,
      field: "alfabeto",
      message: error instanceof Error ? error.message : "Invalid alfabeto event",
    });
  }
}

// === Step 3: Pitch resolution and leaf construction ===

/**
 * Convert validated events to LyLeaf nodes with resolved pitches and indicators.
 */
export function eventsToLeaves(
  bars: EngraveBar[],
  params: EngraveParams,
  model: InstrumentModel,
  courses?: number[][]
): LyLeaf[] {
  assertAuthorityPathRuntime("authority.compiler.notation-projection", "production");
  const leaves: LyLeaf[] = [];
  let isFirstLeaf = true;

  for (let barIdx = 0; barIdx < bars.length; barIdx++) {
    const bar = bars[barIdx];
    const isFirstBar = barIdx === 0;

    for (let evIdx = 0; evIdx < bar.events.length; evIdx++) {
      const event = bar.events[evIdx];
      const isLastInBar = evIdx === bar.events.length - 1;
      const isFirstInBar = evIdx === 0;

      const indicators = buildLeadingIndicators(params, bar, isFirstLeaf, isFirstBar, isFirstInBar);
      indicators.push(...eventIdentityIndicators(event));
      const leaf = resolveEvent(event, model, indicators, courses?.[leaves.length]);

      if (isLastInBar) {
        leaf.indicators.push({ kind: "bar_check" });
      }

      leaves.push(leaf);
      isFirstLeaf = false;
    }
  }

  return leaves;
}

/**
 * Resolve a single event to a LyLeaf with the given pre-indicators.
 */
function resolveEvent(
  event: EngraveMusicEvent,
  model: InstrumentModel,
  indicators: LyIndicator[],
  courses?: number[]
): LyLeaf {
  const rhythmicIndicators = tupletIndicators(event);
  indicators = [
    ...rhythmicIndicators.filter((item) => item.kind === "literal" && item.site === "before"),
    ...(event.stem_direction
      ? [
          {
            kind: "literal" as const,
            text: event.stem_direction === "up" ? "\\stemUp" : "\\stemDown",
            site: "before" as const,
          },
        ]
      : []),
    ...indicators,
  ];
  const closingIndicators = rhythmicIndicators.filter(
    (item) => item.kind === "literal" && item.site === "after"
  );
  if (event.type === "note") {
    const afterIndicators = noteIndicators(event);
    const allIndicators = [...indicators, ...afterIndicators];

    const pitch =
      event.input === "position" ? model.soundingPitch(event.course, event.fret) : event.pitch;
    const course = event.input === "position" ? event.course : courses?.[0];
    if (course !== undefined) {
      allIndicators.push({ kind: "literal", text: `\\${course}`, site: "after" });
    }
    return lyNote(scientificToLilyPond(pitch), event.duration, [
      ...allIndicators,
      ...closingIndicators,
    ]);
  }

  if (event.type === "chord") {
    const pitches = event.positions.map((pos, index) => {
      const tie = pos.tie && !event.tie ? "~" : "";
      const pitch =
        pos.input === "position" ? model.soundingPitch(pos.course, pos.fret) : pos.pitch;
      const course = pos.input === "position" ? pos.course : courses?.[index];
      const string = course === undefined ? "" : `\\${course}`;
      return scientificToLilyPond(pitch) + tie + string;
    });

    const afterIndicators: LyIndicator[] = [];
    if (event.tie) afterIndicators.push({ kind: "tie" });
    if (event.ornament) afterIndicators.push({ kind: "ornament", name: event.ornament });

    return lyChord(pitches, event.duration, [
      ...indicators,
      ...afterIndicators,
      ...closingIndicators,
    ]);
  }

  if (event.type === "alfabeto" || event.type === "alfabeto_chord") {
    const match = selectAlfabetoMatch(event);

    if (!match) {
      throw new EngraveValidationError(describeMissingAlfabetoMatch(event), [
        { bar: 0, field: event.type, message: describeMissingAlfabetoMatch(event) },
      ]);
    }

    const pitches = match.positions.map((position) => {
      const pitch = model.soundingPitch(position.course, position.fret);
      return `${scientificToLilyPond(pitch)}\\${position.course}`;
    });
    const afterIndicators: LyIndicator[] = [];

    if (event.type === "alfabeto") {
      afterIndicators.push({
        kind: "literal",
        text: `^\\markup { "${escapeLilyPondString(match.letter)}" }`,
        site: "after",
      });
    }

    if (event.tie) afterIndicators.push({ kind: "tie" });

    return lyChord(pitches, event.duration, [
      ...indicators,
      ...afterIndicators,
      ...closingIndicators,
    ]);
  }

  // Rest
  const rest = event as RestEvent;
  return lyRest(rest.duration, rest.spacer ?? false, [...indicators, ...closingIndicators]);
}

type AnyAlfabetoEvent = AlfabetoEvent | AlfabetoChordEvent;

function selectAlfabetoMatch(event: AnyAlfabetoEvent): AlfabetoMatch | undefined {
  return resolveAlfabetoMatch(event);
}

function resolveAlfabetoMatch(event: AnyAlfabetoEvent): AlfabetoMatch | undefined {
  assertAuthorityPathRuntime("authority.validator.alfabeto-quarantine-denial", "production");
  const request = normalizeAlfabetoEvent(event);
  const chartId = request.chartId ?? "tyler-universal";

  const result = alfabetoLookup({
    chordName: request.chordName,
    pitchClasses: request.pitchClasses,
    chartId,
    maxFret: request.maxFret,
    includeBarreVariants: request.includeBarreVariants,
  });

  if (result.status === "review_required") {
    throw new AlfabetoReviewRequiredError(result);
  }

  if (!request.chordName && !request.pitchClasses) {
    return undefined;
  }

  const matches = request.letter
    ? result.matches.filter((match) => match.letter === request.letter)
    : result.matches;

  return matches[0];
}

type NormalizedAlfabetoEvent = {
  chordName?: string;
  pitchClasses?: readonly number[];
  chartId?: "tyler-universal" | "foscarini";
  maxFret?: number;
  includeBarreVariants?: boolean;
  letter?: string;
};

function normalizeAlfabetoEvent(event: AnyAlfabetoEvent): NormalizedAlfabetoEvent {
  if (event.type === "alfabeto_chord") {
    return {
      chordName: event.chord_name,
      chartId: event.chart_id,
      letter: event.prefer,
    };
  }

  return {
    chordName: event.chordName,
    pitchClasses: event.pitchClasses,
    chartId: event.chartId,
    maxFret: event.maxFret,
    includeBarreVariants: event.includeBarreVariants,
    letter: event.letter,
  };
}

function describeMissingAlfabetoMatch(event: AnyAlfabetoEvent): string {
  const request = normalizeAlfabetoEvent(event);

  if (request.letter && !request.chordName && !request.pitchClasses) {
    return `No authorized alfabeto chart shape found for letter "${request.letter}"`;
  }

  if (!request.chordName && !request.pitchClasses) {
    return "Alfabeto event requires chordName, pitchClasses, or letter";
  }

  const target = request.chordName ?? `pitch classes ${request.pitchClasses?.join(",")}`;
  const letter = request.letter ? ` and letter "${request.letter}"` : "";
  return `No authorized alfabeto match found for ${target}${letter}`;
}

function noteIndicators(event: PositionNote | PitchNote): LyIndicator[] {
  const indicators: LyIndicator[] = [];

  if (event.tie) indicators.push({ kind: "tie" });
  if (event.slur_start) indicators.push({ kind: "slur_start" });
  if (event.slur_end) indicators.push({ kind: "slur_end" });
  if (event.ornament) indicators.push({ kind: "ornament", name: event.ornament });

  return indicators;
}

// === Main entry point ===

/**
 * Run the full engrave pipeline: resolve → validate → resolve pitches →
 * build LyTree → serialize.
 */
export function engrave(params: EngraveParams): EngraveResult {
  assertAuthorityPathRuntime("authority.compiler.notation-projection", "production");
  // Step 0: Validate structure when called directly (routes validate schema first).
  validateStructure(params);

  // Step 1: Resolve instrument and template
  const { vars, model, templateId } = resolveInstrument(params);

  // Step 2: Validate events (tab + global time/key)
  const { warnings, voicings } = validateEvents(params.bars, model, params);
  for (const voice of params.notation_voices ?? []) {
    validateEvents(voice.bars, model, params);
  }
  let fingering: EngraveResult["fingering"];
  if (params.instrument === "baroque-lute-13") {
    try {
      const weights = params.placement === "weiss" ? weissWeights : null;
      fingering = planLuteFingering(params, model, voicings, weights);
    } catch (error) {
      if (!(error instanceof FingeringError)) throw error;
      throw new EngraveValidationError(error.message, [
        { bar: error.bar, event: error.event, field: "fingering", message: error.message },
      ]);
    }
    for (const { bar, event, notes } of fingering) {
      for (const pos of notes) {
        if (pos.fret && model.isDiapason(pos.course) && !pos.held) {
          warnings.push(
            `Bar ${bar}, event ${event}: fretted diapason on course ${pos.course}, fret ${pos.fret}`
          );
        }
      }
    }
  }

  // Step 2b: Validate melody if present
  if (params.melody) {
    validateMelody(params.melody);
  }

  // Step 3: Resolve pitches → LyLeaf[]
  const courses = fingering?.map((event) => event.notes.map((note) => note.course));
  const musicLeaves = eventsToLeaves(params.bars, params, model, courses);
  if (fingering) {
    applyLuteMarks(musicLeaves, fingering, params.fingering ?? "clean", params.lute_layers);
  }
  const notationVoiceLeaves = params.notation_voices?.map((voice) => ({
    id: voice.id,
    leaves: eventsToLeaves(voice.bars, params, model),
  }));

  // Step 4: Build LyTree based on template strategy
  const { file, templateWarnings } = buildLyFile(
    params,
    vars,
    model,
    templateId,
    musicLeaves,
    notationVoiceLeaves
  );

  // Step 5: Serialize
  const source = serializeFile(file);

  return {
    source,
    warnings: [...warnings, ...templateWarnings],
    ...(fingering && { fingering }),
  };
}

/**
 * Guard structural invariants for direct engrave() callers.
 * HTTP routes perform full TypeBox decoding before calling engrave(), but tests
 * and server-side callers can construct EngraveParams values directly.
 */
function validateStructure(params: EngraveParams): void {
  const errors: ValidationDetail[] = [];

  if (!Array.isArray(params.bars) || params.bars.length === 0) {
    errors.push({ bar: 0, field: "bars", message: "Engrave params must include at least one bar" });
  } else {
    for (let barIdx = 0; barIdx < params.bars.length; barIdx++) {
      const bar = params.bars[barIdx];
      const barNum = barIdx + 1;

      if (!Array.isArray(bar.events) || bar.events.length === 0) {
        errors.push({
          bar: barNum,
          field: "events",
          message: `Bar ${barNum} must include at least one event`,
        });
      }
    }
  }

  if (errors.length > 0) {
    const summary = errors.map((e) => e.message).join("; ");
    throw new EngraveValidationError(`Validation failed: ${summary}`, errors);
  }
}

/**
 * Build the complete LyFile for the given template strategy.
 */
function buildLyFile(
  params: EngraveParams,
  vars: InstrumentLyVars,
  model: InstrumentModel,
  templateId: EngraveTemplateId,
  musicLeaves: LyLeaf[],
  notationVoiceLeaves?: Array<{ id: string; leaves: LyLeaf[] }>
): { file: LyFile; templateWarnings: string[] } {
  const header: Record<string, string> = {};

  if (params.title) header.title = params.title;
  if (params.composer) header.composer = params.composer;
  const lute = params.instrument === "baroque-lute-13";
  if (lute) {
    header.title = params.title?.trim() || "13-course baroque lute";
    const pitches = (courses: number[]) =>
      courses
        .map((course) => model.soundingPitch(course, 0).replace("b", "♭").replace("#", "♯"))
        .join("  ");
    header.subtitle = `1–6   ${pitches([1, 2, 3, 4, 5, 6])}       ·       7–13   ${pitches([7, 8, 9, 10, 11, 12, 13])}`;
    const instance = model.exactInstance();
    if (instance) {
      header.pdfsubject = `${instance.tuningState.variant} configuration · instrument instance ${instance.contentDigest}`;
    }
  } else if (params.instrument_instance_digest) {
    const configuration = params.stringing
      ? `${params.stringing} stringing`
      : `${params.instrument_configuration ?? "exact"} configuration`;
    header.subtitle = `${configuration} · instrument instance ${params.instrument_instance_digest.slice(0, 12)}`;
  }

  const diapasonTuning =
    params.diapason_scheme || model.exactInstance()
      ? lilyPondDiapasonTuning(model.diapasonPitches())
      : undefined;
  const templateResult = dispatchTemplate(
    templateId,
    musicLeaves,
    vars,
    params,
    diapasonTuning,
    notationVoiceLeaves
  );
  const scoreChildren = templateResult.scoreChildren;
  const variables = templateResult.variables ?? [];
  if (lute) {
    const sign =
      params.course_13_sign ?? model.exactInstance()?.courses[12]?.notationIdentity ?? "13";
    if (sign !== "13" && sign !== "?" && sign !== "6") {
      throw new EngraveValidationError("Invalid course 13 sign", [
        { bar: 0, field: "course_13_sign", message: "Choose 13, ? or 6." },
      ]);
    }
    variables.unshift({ name: vars.tabFormat, body: `#(lute-format "${sign}")`, braces: false });
  }
  const templateWarnings = templateResult.warnings ?? [];

  const file: LyFile = {
    version: "2.24.0",
    includes: [vars.include],
    header: Object.keys(header).length > 0 ? header : undefined,
    variables: variables.length > 0 ? variables : undefined,
    score: lyScore(scoreChildren, { simultaneous: true }),
    layout: true,
    midi: params.tempo ? { tempo: params.tempo } : { tempo: 72 },
  };

  return { file, templateWarnings };
}

function lilyPondDiapasonTuning(pitches: Map<number, string>): string | undefined {
  if (pitches.size === 0) return undefined;
  const lowestToHighest = [...pitches.entries()]
    .sort(([left], [right]) => right - left)
    .map(([, pitch]) => scientificToLilyPond(pitch));
  return `\\stringTuning <${lowestToHighest.join(" ")}>`;
}
