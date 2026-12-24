import type { AgentToolResult } from "@mariozechner/pi-agent-core";
import type { LintViolation, TabPosition } from "../types.js";
import { InstrumentModel } from "./instrument-model.js";
import { loadBrowserProfile } from "./browser-profiles.js";
import { errorMessage } from "./errors.js";
import { assertAuthorityPathRuntime } from "./authority-path-runtime.js";

export function toolResult<T>(text: string, details: T): AgentToolResult<T> {
  return {
    content: [{ type: "text", text }],
    details,
  };
}

export function toolError<T = undefined>(message: string): AgentToolResult<T> {
  return {
    content: [{ type: "text", text: `Error: ${message}` }],
    details: undefined as T,
  };
}

export function formatViolations(violations: LintViolation[]): string {
  assertAuthorityPathRuntime("authority.presentation.claim-labels", "production");
  if (violations.length === 0) {
    return "No voice leading violations found. Passage is clean.";
  }

  const label = violations.length === 1 ? "violation" : "violations";
  const lines = violations.map(
    (violation) => `  Bar ${violation.bar}, beat ${violation.beat}: ${violation.description}`
  );

  return `${violations.length} ${label} found:\n${lines.join("\n")}`;
}

export function formatPositions(positions: TabPosition[]): string {
  assertAuthorityPathRuntime("authority.presentation.claim-labels", "production");
  if (positions.length === 0) {
    return "No playable positions found.";
  }

  return positions
    .map((position) => `Course ${position.course}, fret ${position.fret} (${position.quality})`)
    .join("\n");
}

export function instrumentTool<TDetails>(
  input: string | { instrument: string; diapason_scheme?: string },
  handler: (model: InstrumentModel) => AgentToolResult<TDetails>
): AgentToolResult<TDetails> {
  assertAuthorityPathRuntime("authority.tool.descriptions-defaults", "production");
  try {
    const { instrument, diapason_scheme } =
      typeof input === "string" ? { instrument: input } : input;
    const model = InstrumentModel.fromProfile(loadBrowserProfile(instrument));
    if (diapason_scheme !== undefined) model.setDiapasonScheme(diapason_scheme);
    return handler(model);
  } catch (error) {
    return toolError<TDetails>(errorMessage(error));
  }
}
