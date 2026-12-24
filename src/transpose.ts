import type { AgentTool } from "@mariozechner/pi-agent-core";
import { Note } from "tonal";
import { assertAuthorityPathRuntime } from "./lib/authority-path-runtime.js";
import { InstrumentModel } from "./lib/instrument-model.js";
import { noteToMidi } from "./lib/pitch.js";
import { loadBrowserProfile } from "./lib/browser-profiles.js";
import { errorMessage } from "./lib/errors.js";
import { toolError, toolResult } from "./lib/tool-helpers.js";
import { TransposeParamsSchema } from "./types.js";

export type TransposeResult = {
  original: string[];
  transposed: string[];
  outOfRange: string[];
  requiresFrettedDiapason: string[];
  suggestedKeys: string[];
};

assertAuthorityPathRuntime("authority.ranker.idiomatic-transposition-suggestions", "production");
const IDIOMATIC_KEYS: Record<string, string[]> = {
  "baroque-lute-13": ["D minor", "A minor", "F major", "G minor", "C major"],
  "baroque-guitar-5": ["A minor", "E minor", "C major", "G major", "D minor"],
  "renaissance-lute-6": ["G major", "D minor", "C major", "A minor"],
  "theorbo-14": ["D minor", "G minor", "A minor"],
  "classical-guitar-6": ["E minor", "A minor", "D major", "G major", "C major"],
};

export const transposeTool: AgentTool<typeof TransposeParamsSchema, TransposeResult> = {
  name: "transpose",
  label: "Transpose",
  description:
    "Transpose a set of pitches by a named interval, check against instrument range, and suggest idiomatic keys.",
  parameters: TransposeParamsSchema,
  execute: async (_toolCallId, params) => {
    try {
      const profile = loadBrowserProfile(params.instrument);
      const model = InstrumentModel.fromProfile(profile);
      if (params.diapason_scheme !== undefined) model.setDiapasonScheme(params.diapason_scheme);
      const original = params.source.trim().split(/\s+/);
      const transposed: string[] = [];
      const outOfRange: string[] = [];
      const requiresFrettedDiapason: string[] = [];

      const range = profile.range;
      const rangeLow = range ? noteToMidi(range.lowest) : undefined;
      const rangeHigh = range ? noteToMidi(range.highest) : undefined;

      for (const pitch of original) {
        const result = Note.transpose(pitch, params.interval);

        if (!result || result === "") {
          return toolError(`Could not transpose pitch "${pitch}" by interval "${params.interval}"`);
        }

        transposed.push(result);

        const midi = Note.midi(result);

        if (profile.diapason_schemes) {
          const [preferred] = model.positionsForPitch(result);
          if (!preferred) outOfRange.push(result);
          else if (preferred.quality === "fretted_diapason") requiresFrettedDiapason.push(result);
        } else if (midi !== null && rangeLow !== undefined && rangeHigh !== undefined) {
          if (midi < rangeLow || midi > rangeHigh) {
            outOfRange.push(result);
          }
        }
      }

      const suggestedKeys = IDIOMATIC_KEYS[params.instrument] ?? [];

      const outOfRangeNote =
        outOfRange.length > 0
          ? ` ${outOfRange.length} unavailable in this tuning: ${outOfRange.join(", ")}.`
          : " 0 out of range.";

      const fallback = requiresFrettedDiapason.length
        ? ` Requires fretting a diapason in this tuning: ${requiresFrettedDiapason.join(", ")}.`
        : "";
      const summary = `Transposed ${original.length} pitch(es) by ${params.interval} to ${transposed.join(" ")}.${outOfRangeNote}${fallback} Common keys for ${params.instrument}: ${suggestedKeys.join(", ") || "none listed"}.`;

      return toolResult(summary, {
        original,
        transposed,
        outOfRange,
        requiresFrettedDiapason,
        suggestedKeys,
      });
    } catch (error) {
      return toolError(errorMessage(error));
    }
  },
};
