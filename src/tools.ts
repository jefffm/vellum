import type { AgentTool } from "@mariozechner/pi-agent-core";
import {
  alfabetoLookup,
  type AlfabetoLookupParams as AlfabetoLookupLibraryParams,
  type AlfabetoLookupResult,
} from "./lib/alfabeto/index.js";
import { createBaroqueGuitarInstance } from "./lib/instrument-instance.js";
import { assertAuthorityPathRuntime } from "./lib/authority-path-runtime.js";
import { distinctCourseAssignments, InstrumentModel } from "./lib/instrument-model.js";
import { parseLilyPondDuration } from "./lib/music-utils.js";
import { noteToMidi } from "./lib/pitch.js";
import { errorMessage } from "./lib/errors.js";
import { runTheoryOperation, type TheoryValue } from "./theory.js";
import { formatPositions, instrumentTool, toolError, toolResult } from "./lib/tool-helpers.js";
import { analyzeTool, compileTool, engraveTool, lintTool } from "./server-tools.js";
import { transposeTool } from "./transpose.js";
import { diapasonsTool } from "./diapasons.js";
import { fretboardTool } from "./fretboard.js";
import {
  AlfabetoLookupParamsSchema,
  CheckPlayabilityParamsSchema,
  TabulateParamsSchema,
  TheoryParamsSchema,
  VoicingsParamsSchema,
  type CheckPlayabilityParams,
  type PassageNote,
  type PlayabilityResult,
  type TabPosition,
  type Violation,
  type Voicing,
} from "./types.js";

export const tabulateTool: AgentTool<typeof TabulateParamsSchema, { positions: TabPosition[] }> = {
  name: "tabulate",
  label: "Tabulate",
  description:
    "Find all playable course/fret positions for a pitch on a historical plucked instrument.",
  parameters: TabulateParamsSchema,
  execute: async (_toolCallId, params) =>
    instrumentTool(params, (model) => {
      const positions = model.positionsForPitch(params.pitch);
      const summary =
        positions.length === 0
          ? `No playable positions found for ${params.pitch} on ${params.instrument}.`
          : `${params.pitch} on ${params.instrument}:\n${formatPositions(positions)}`;

      return toolResult(summary, { positions });
    }),
};

export const voicingsTool: AgentTool<typeof VoicingsParamsSchema, { voicings: Voicing[] }> = {
  name: "voicings",
  label: "Voicings",
  description:
    "Enumerate playable chord voicings for a set of pitches on a historical plucked instrument.",
  parameters: VoicingsParamsSchema,
  execute: async (_toolCallId, params) =>
    instrumentTool(params, (model) => {
      const voicings = model.voicingsForChord(params.notes, params.max_stretch);
      const summary =
        voicings.length === 0
          ? `No playable voicings found for ${params.notes.join(", ")} on ${params.instrument}.`
          : `Top voicings for ${params.notes.join(", ")} on ${params.instrument}:\n${formatVoicings(voicings.slice(0, 5))}`;

      return toolResult(summary, { voicings });
    }),
};

export const checkPlayabilityTool: AgentTool<
  typeof CheckPlayabilityParamsSchema,
  PlayabilityResult
> = {
  name: "check_playability",
  label: "Check Playability",
  description:
    "Check pitches, fingerings and holds within each bar. Set onset in quarters from bar start. " +
    "Notes without onsets attack together at 0. Split holds at barlines.",
  parameters: CheckPlayabilityParamsSchema,
  execute: async (_toolCallId, params) =>
    instrumentTool(params, (model) => {
      const details = checkPlayability(model, params);
      const summary =
        details.violations.length === 0
          ? `Passage is playable on ${params.instrument}. Difficulty: ${details.difficulty}.`
          : `${details.violations.length} playability violation(s) on ${params.instrument}. Difficulty: ${details.difficulty}.\n${formatPlayabilityViolations(details.violations)}`;

      return toolResult(summary, details);
    }),
};

export const alfabetoLookupTool: AgentTool<
  typeof AlfabetoLookupParamsSchema,
  AlfabetoLookupResult
> = {
  name: "alfabeto_lookup",
  label: "Alfabeto Lookup",
  description:
    "Resolve alfabeto shapes only from an exact rights-authorized chart release. Quarantined built-in chart locators return structured review_required without exposing or using chart data.",
  parameters: AlfabetoLookupParamsSchema,
  execute: async (_toolCallId, params) => {
    try {
      const lookupParams = normalizeAlfabetoLookupParams(params);
      const result = alfabetoLookup(lookupParams);
      return toolResult(formatAlfabetoLookup(result, lookupParams.chordName), result);
    } catch (error) {
      return toolError(errorMessage(error));
    }
  },
};

export const theoryTool: AgentTool<
  typeof TheoryParamsSchema,
  { operation: string; result: TheoryValue }
> = {
  name: "theory",
  label: "Theory",
  description:
    "Run instant browser-side tonal.js theory operations such as intervals, transposition, chords, scales, Roman numerals, and enharmonics.",
  parameters: TheoryParamsSchema,
  execute: async (_toolCallId, params) => {
    try {
      const result = runTheoryOperation(params);
      return toolResult(formatTheoryResult(params.operation, result), {
        operation: params.operation,
        result,
      });
    } catch (error) {
      return toolError(errorMessage(error));
    }
  },
};

assertAuthorityPathRuntime("authority.tool.descriptions-defaults", "production");
export const tools = [
  tabulateTool,
  voicingsTool,
  checkPlayabilityTool,
  alfabetoLookupTool,
  theoryTool,
  compileTool,
  engraveTool,
  analyzeTool,
  lintTool,
  transposeTool,
  diapasonsTool,
  fretboardTool,
];

function normalizeAlfabetoLookupParams(
  params: import("./types.js").AlfabetoLookupParams
): AlfabetoLookupLibraryParams {
  return {
    chordName: params.chord_name ?? params.chordName,
    pitchClasses: params.pitch_classes ?? params.pitchClasses,
    chartId: params.chart_id ?? params.chartId,
    maxFret: params.max_fret ?? params.maxFret,
    includeBarreVariants: params.include_barre ?? params.includeBarreVariants,
    instrumentInstance: params.stringing
      ? createBaroqueGuitarInstance(params.stringing)
      : undefined,
  };
}

function formatAlfabetoLookup(result: AlfabetoLookupResult, chordName?: string): string {
  const label = chordName ? ` for ${chordName}` : "";

  if (result.status === "review_required") {
    return [
      `review_required: no alfabeto chart data was used${label}.`,
      result.reviewRequired.message,
      `artifact: ${result.reviewRequired.artifactId}`,
      `reason: ${result.reviewRequired.code}`,
    ].join("\n");
  }

  if (result.matches.length === 0) {
    return `No alfabeto matches found${label} in ${result.chartId}.`;
  }

  const lines = [`${result.matches.length} alfabeto match(es)${label} in ${result.chartId}:`];

  for (const [index, match] of result.matches.slice(0, 8).entries()) {
    const source =
      match.source === "barre"
        ? `barre at fret ${match.barreAt} from ${match.baseShape}`
        : "standard";
    const positions = match.positions
      .map((position) => `course ${position.course} fret ${position.fret}`)
      .join(", ");
    lines.push(`${index + 1}. ${match.letter} — ${match.chord} (${source}): ${positions}`);
    if (match.physicalSoundingPitches) {
      lines.push(`   exact sounding set: ${match.physicalSoundingPitches.join(" + ")}`);
    }
  }

  if (result.matches.length > 8) {
    lines.push(`...and ${result.matches.length - 8} more.`);
  }

  return lines.join("\n");
}

function formatTheoryResult(operation: string, result: TheoryValue): string {
  if (Array.isArray(result)) {
    return `${operation}: ${result.join(", ")}`;
  }

  if (typeof result === "string") {
    return `${operation}: ${result}`;
  }

  return `${operation}: ${result.roman} in ${result.key} = ${result.chord}`;
}

type HeldPosition = TabPosition & { end: number };

function durationInQuarters(duration: PassageNote["duration"]): number {
  if (typeof duration !== "string") return duration ?? 0;
  const { numerator, denominator } = parseLilyPondDuration(duration).quarters;
  return numerator / denominator;
}

function checkPlayability(
  model: InstrumentModel,
  { bars, instrument }: CheckPlayabilityParams
): PlayabilityResult {
  assertAuthorityPathRuntime("authority.validator.ergonomic-thresholds", "production");
  const violations: Violation[] = [];
  let difficultyScore = 0;

  for (const bar of bars) {
    const attacks = new Map<number, PassageNote[]>();
    const positions: TabPosition[] = [];
    for (const note of bar.notes) {
      const onset = note.onset ?? 0;
      if (!attacks.has(onset)) attacks.set(onset, []);
      attacks.get(onset)!.push(note);
    }

    // A pitch-only note can have alternatives. Keep each possible fingering until
    // release so it cannot silently switch courses midway through a hold.
    let held: HeldPosition[][] = [[]];
    for (const [onset, notes] of [...attacks].sort(([a], [b]) => a - b)) {
      const flag = (type: Violation["type"], description: string) => {
        violations.push({ bar: bar.bar, type, description: `At quarter ${onset}: ${description}` });
      };
      const attack =
        instrument === "baroque-lute-13"
          ? (notes.find((note) => note.attack !== undefined)?.attack ?? "together")
          : "together";
      if (
        instrument === "baroque-lute-13" &&
        notes.some((note) => note.attack !== undefined && note.attack !== attack)
      ) {
        flag("rh_pattern", "Conflicting attack types at the same onset. Choose one for the chord.");
      } else if (attack === "together" && notes.length > 4) {
        flag("rh_pattern", `${notes.length} simultaneous attacks exceed the four-finger pattern`);
        difficultyScore = 2;
      } else if (notes.length > 3 && model.courseCount() > 5) {
        difficultyScore = 2;
      }

      const choices: HeldPosition[][] = [];
      for (const { position, pitch, duration } of notes) {
        const end = onset + durationInQuarters(duration);
        if (position) {
          const violation = validatePositionRange(model, position, bar.bar);
          if (violation) {
            flag(violation.type, violation.description);
            continue;
          }
          const sounding = model.soundingPitch(position.course, position.fret);
          if (noteToMidi(sounding) !== noteToMidi(pitch)) {
            flag(
              "pitch_mismatch",
              `Course ${position.course}, fret ${position.fret} sounds ${sounding}, expected ${pitch}`
            );
          }
          positions.push(position);
          choices.push([{ ...position, end }]);
        } else {
          const options = model.positionsForPitch(pitch);
          if (options.length === 0) {
            flag("out_of_range", `Pitch ${pitch} is outside the playable range for this tuning`);
            continue;
          }
          choices.push(options.map((option) => ({ ...option, end })));
        }
      }

      const next = new Map<string, HeldPosition[]>();
      let stretch: Violation | undefined;
      for (const previous of held) {
        const sustained = previous.filter((pos) => pos.end > onset).map((pos) => [pos]);
        for (const assignment of distinctCourseAssignments([...sustained, ...choices])) {
          const result = model.isPlayable(assignment);
          if (!result.ok) {
            stretch = result.violations[0];
            continue;
          }
          const remaining = assignment.filter((pos) => pos.end > onset);
          next.set(JSON.stringify(remaining), remaining);
        }
      }

      if (next.size === 0) {
        if (stretch) {
          flag("stretch", stretch.description);
          difficultyScore = 2;
        } else {
          flag("same_course", "Cannot assign held and newly attacked notes to distinct courses");
        }
        break;
      }
      held = [...next.values()];
    }

    if (countPositionShifts(positions) > 2) {
      difficultyScore = Math.max(difficultyScore, 1);
    }
  }

  if (violations.length > 0) {
    difficultyScore = Math.max(difficultyScore, 1);
  }

  return {
    violations,
    difficulty:
      difficultyScore >= 2 ? "advanced" : difficultyScore === 1 ? "intermediate" : "beginner",
    flagged_bars: [...new Set(violations.map((violation) => violation.bar))].sort((a, b) => a - b),
  };
}

function validatePositionRange(
  model: InstrumentModel,
  position: TabPosition,
  bar: number
): Violation | undefined {
  if (
    !Number.isInteger(position.course) ||
    position.course < 1 ||
    position.course > model.courseCount()
  ) {
    return {
      bar,
      type: "out_of_range",
      description: `Course ${position.course} is outside 1-${model.courseCount()}`,
    };
  }

  if (!Number.isInteger(position.fret) || position.fret < 0 || position.fret > model.maxFrets()) {
    return {
      bar,
      type: "out_of_range",
      description: `Fret ${position.fret} is outside 0-${model.maxFrets()}`,
    };
  }

  if (!model.isFretted(position.course) && position.fret !== 0) {
    return {
      bar,
      type: "out_of_range",
      description: `Course ${position.course} is a diapason and cannot be fretted`,
    };
  }

  return undefined;
}

function countPositionShifts(positions: TabPosition[]): number {
  const fretted = positions
    .filter((position) => position.fret > 0)
    .map((position) => position.fret);

  if (fretted.length <= 1) {
    return 0;
  }

  let shifts = 0;
  for (let index = 1; index < fretted.length; index += 1) {
    if (Math.abs(fretted[index] - fretted[index - 1]) > 2) {
      shifts += 1;
    }
  }

  return shifts;
}

function formatPlayabilityViolations(violations: Violation[]): string {
  return violations
    .map((violation) => `Bar ${violation.bar}: ${violation.type} — ${violation.description}`)
    .join("\n");
}

function formatVoicings(voicings: Voicing[]): string {
  return voicings
    .map((voicing, index) => {
      const positions = voicing.positions
        .map((position) => {
          const fallback = position.quality === "fretted_diapason" ? " (fretted diapason)" : "";
          return `course ${position.course} fret ${position.fret}${fallback}`;
        })
        .join(", ");
      return `${index + 1}. stretch ${voicing.stretch}, open strings ${voicing.open_strings}, campanella ${voicing.campanella_score}: ${positions}`;
    })
    .join("\n");
}
