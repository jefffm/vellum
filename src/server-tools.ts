import { EngraveParamsSchema, type EngraveResult } from "./lib/engrave-schema.js";
import { createServerTool } from "./lib/create-server-tool.js";
import {
  AnalyzeParamsSchema,
  CompileParamsSchema,
  LintParamsSchema,
  type AnalysisResult,
  type CompileResult,
  type LintViolation,
} from "./types.js";

export const compileTool = createServerTool<typeof CompileParamsSchema, CompileResult>({
  name: "compile",
  label: "Compile",
  description:
    "Compile LilyPond source into SVG/PDF notation output. For generated tablature use the exact engrave: reference returned by engrave as source. Mandatory after generating or modifying LilyPond; on errors, revise and recompile without asking the user until the bounded retry limit is reached.",
  parameters: CompileParamsSchema,
  endpoint: "/api/compile",
  formatContent: (result) => {
    if (result.errors.length > 0) {
      const hasEnvironmentError = result.errors.some((error) => error.type === "environment");
      const lines = result.errors.map((error) => `  Line ${error.line}: ${error.message}`);
      const hasStringAssignmentError = result.errors.some(
        (error) => error.type === "string_assignment" || /no string for pitch/i.test(error.message)
      );

      if (hasEnvironmentError) {
        lines.push(
          "Hint: This is a local environment problem, not a notation problem. Do not claim success or create final artifacts until LilyPond is available."
        );
      }

      if (hasStringAssignmentError) {
        lines.push(
          "Hint: LilyPond could not infer playable strings/frets. Use tabulate/voicings/check_playability and explicit tab-first course/fret mappings instead of automatic string assignment."
        );
      }

      return `Compilation failed with ${result.errors.length} error(s):\n${lines.join("\n")}`;
    }

    if (!result.svg && !result.pdf)
      return "No score artifact returned. Compilation could not be verified.";
    const parts = ["Compiled successfully."];
    if (result.barCount) parts.push(`${result.barCount} bar${result.barCount === 1 ? "" : "s"}.`);
    if (result.voiceCount)
      parts.push(`${result.voiceCount} voice${result.voiceCount === 1 ? "" : "s"}.`);
    parts.push("No errors.");
    return parts.join(" ");
  },
});

export const engraveTool = createServerTool<typeof EngraveParamsSchema, EngraveResult>({
  name: "engrave",
  label: "Engrave",
  description:
    "Generate valid LilyPond source from structured musical data (positions, pitches, durations). " +
    "Use after tabulate/voicings to produce notation without hand-writing LilyPond syntax. " +
    "For a tab position note, use { type: 'note', input: 'position', course, fret, duration }. " +
    "For a pitch note, use { type: 'note', input: 'pitch', pitch, duration }. " +
    "On baroque-lute-13, set fingering to clean, editorial or study. Provide the whole phrase. " +
    "Use role to identify voices and optional left or right to pin fingers on individual notes or chord members. " +
    "Do not put a pitch name in the input field. " +
    "Validates all input, resolves pitches, and builds output matching the chosen template.",
  parameters: EngraveParamsSchema,
  endpoint: "/api/engrave",
  formatContent: (result, toolCallId) => {
    const parts = ["Engraved LilyPond source successfully."];
    if (result.fingering) {
      parts.push("Fingering by bar.event in input order (course/fret, left, right).");
      for (const event of result.fingering) {
        const notes = event.notes.map((n) => {
          const left = n.substituteFrom ? `${n.substituteFrom}→${n.left}` : (n.left ?? "-");
          const right = n.held ? "hold" : n.slur ? "slur" : n.right;
          return `${n.course}/${n.fret} ${left} ${right}`;
        });
        const { barre, shift, damp, prepare, attack } = event;
        const cues = [
          attack === "together" ? undefined : attack,
          barre && `barré fret ${barre.fret} courses ${barre.from}–${barre.to}`,
          shift && `position ${shift}`,
          prepare && `prepare thumb on ${prepare}`,
          damp && `damp ${damp.join(",")}`,
        ].filter(Boolean);
        parts.push(
          [`${event.bar}.${event.event}`, notes.join(", ") || "rest", ...cues].join(" · ")
        );
      }
    }
    if (result.warnings.length > 0) {
      parts.push(`Warnings: ${result.warnings.join("; ")}`);
    } else {
      parts.push("No warnings.");
    }
    parts.push(`Compile using source ${JSON.stringify("engrave:" + toolCallId)}.`);
    return parts.join(" ");
  },
});

export const analyzeTool = createServerTool<typeof AnalyzeParamsSchema, AnalysisResult>({
  name: "analyze",
  label: "Analyze",
  description:
    "Read a MusicXML score including individual timed voices, key, meter and harmony. Use source attachment:<filename> for an uploaded score, or pass the raw XML.",
  parameters: AnalyzeParamsSchema,
  endpoint: "/api/analyze",
  formatContent: (result) => {
    const lines = [`Key: ${result.key}`, `Time: ${result.timeSignature}`];

    if (result.voices.length > 0) {
      lines.push(
        `Voices: ${result.voices
          .map((voice) => `${voice.name} (${voice.lowest}–${voice.highest})`)
          .join(", ")}`
      );
    }

    if (result.chords.length > 0) {
      lines.push("Chord progression:");
      const byBar = new Map<number, string[]>();

      for (const chord of result.chords) {
        const label = chord.romanNumeral ?? chord.chord ?? chord.pitches.join(",");
        const bar = byBar.get(chord.bar) ?? [];
        bar.push(label);
        byBar.set(chord.bar, bar);
      }

      for (const [bar, chords] of byBar) {
        lines.push(`  Bar ${bar}: ${chords.join(" | ")}`);
      }
    }

    if (result.events?.length) {
      lines.push(
        "Source events by part and voice, with onset from bar start and duration in quarter notes"
      );
      for (const event of result.events) {
        const note = event.type === "rest" ? "rest" : event.pitch;
        const tie = event.type === "note" && event.tie ? " tie " + event.tie : "";
        lines.push(
          `Part ${event.partIndex} ${event.part}, voice ${event.voice}, bar ${event.bar}, onset ${event.onset}, duration ${event.duration}, ${note}${tie}`
        );
      }
    }
    return lines.join("\n");
  },
});

export const lintTool = createServerTool<typeof LintParamsSchema, { violations: LintViolation[] }>({
  name: "lint",
  label: "Lint",
  description:
    "Check MusicXML only (raw XML or attachment:<filename>) for optional stylistic guidance including parallel fifths/octaves, voice crossing, spacing, unresolved leading tones.",
  parameters: LintParamsSchema,
  endpoint: "/api/lint",
  formatContent: (result) => {
    if (result.violations.length === 0) {
      return "No voice leading violations found. Passage is clean.";
    }

    const header = `${result.violations.length} violation(s) found:`;
    const items = result.violations.map(
      (violation) =>
        `  Bar ${violation.bar}, beat ${violation.beat}: ${violation.description} [${violation.voices.join(", ")}]`
    );
    return [header, ...items].join("\n");
  },
});
