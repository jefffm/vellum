import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { RequestHandler } from "express";
import { assertAuthorityPathRuntime } from "../../lib/authority-path-runtime.js";
import path from "node:path";
import process from "node:process";
import {
  AnalysisResultSchema,
  AnalyzeParamsSchema,
  ChordAnalysisSchema,
  ChordifyParamsSchema,
  LintParamsSchema,
  LintViolationSchema,
  type AnalysisResult,
  type AnalyzeParams,
  type ChordAnalysis,
  type ChordifyParams,
  type LintParams,
  type LintViolation,
} from "../../types.js";
import { ApiRouteError, createApiRoute } from "./create-route.js";
import { SubprocessRunner } from "./subprocess.js";

export type TheoryRouteOptions = {
  runner?: Pick<SubprocessRunner, "run">;
  timeout?: number;
  theoryPath?: string;
};

const DEFAULT_TIMEOUT = 30_000;
const LintResultSchema = Type.Object({ violations: Type.Array(LintViolationSchema) });

export function createChordifyRoute(options: TheoryRouteOptions = {}): RequestHandler {
  const runner = options.runner ?? new SubprocessRunner(options.timeout ?? DEFAULT_TIMEOUT);
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;

  return createApiRoute<ChordifyParams, ChordAnalysis[]>({
    validate: (body) => Value.Decode(ChordifyParamsSchema, body),
    handler: async (params) =>
      normalizeChordifyResult(
        await runTheorySubcommand("chordify", params.source, runner, timeout, options.theoryPath)
      ),
  });
}

export function createAnalyzeRoute(options: TheoryRouteOptions = {}): RequestHandler {
  const runner = options.runner ?? new SubprocessRunner(options.timeout ?? DEFAULT_TIMEOUT);
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;

  return createApiRoute<AnalyzeParams, AnalysisResult>({
    validate: (body) => Value.Decode(AnalyzeParamsSchema, requireMusicXml(body)),
    handler: async (params) =>
      normalizeAnalysisResult(
        await runTheorySubcommand("analyze", params.source, runner, timeout, options.theoryPath)
      ),
  });
}

export function createLintRoute(options: TheoryRouteOptions = {}): RequestHandler {
  const runner = options.runner ?? new SubprocessRunner(options.timeout ?? DEFAULT_TIMEOUT);
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;

  return createApiRoute<LintParams, { violations: LintViolation[] }>({
    validate: (body) => Value.Decode(LintParamsSchema, requireMusicXml(body)),
    handler: async (params) =>
      normalizeLintResult(
        await runTheorySubcommand("lint", params.source, runner, timeout, options.theoryPath),
        params.rules
      ),
  });
}

function requireMusicXml(body: unknown): unknown {
  if (isRecord(body) && body.format !== undefined && body.format !== "musicxml") {
    throw new Error("Only MusicXML is supported. Provide uncompressed MusicXML text.");
  }
  return body;
}

type TheorySubcommand = "chordify" | "analyze" | "lint";

async function runTheorySubcommand(
  subcommand: TheorySubcommand,
  source: string,
  runner: Pick<SubprocessRunner, "run">,
  timeout: number,
  theoryPath = defaultTheoryPath()
): Promise<unknown> {
  if (!source.trimStart().startsWith("<")) {
    throw new ApiRouteError("Expected uncompressed MusicXML text.", 400);
  }
  const result = await runner.run({
    command: "python3",
    args: [theoryPath, subcommand],
    stdin: source,
    timeout,
  });

  if (result.exitCode !== 0) {
    const message =
      parseTheoryError(result.stderr) ??
      `theory.py ${subcommand} exited with code ${result.exitCode}`;
    if (/^Invalid MusicXML:/i.test(message)) {
      throw new ApiRouteError("Invalid MusicXML. Check the uncompressed score.", 400);
    }
    throw new ApiRouteError(message, 500);
  }

  try {
    return JSON.parse(result.stdout) as unknown;
  } catch (error) {
    throw new ApiRouteError(
      `Invalid JSON from theory.py ${subcommand}: ${errorMessage(error)}`,
      500
    );
  }
}

function defaultTheoryPath(): string {
  return path.resolve(process.cwd(), "src/server/theory.py");
}

function normalizeChordifyResult(value: unknown): ChordAnalysis[] {
  assertAuthorityPathRuntime("authority.validator.theory-response-normalization", "production");
  const rawChords = isRecord(value) && Array.isArray(value.chords) ? value.chords : value;
  if (!Array.isArray(rawChords)) {
    throw new ApiRouteError("Invalid chordify response from theory.py", 500);
  }

  return Value.Decode(Type.Array(ChordAnalysisSchema), rawChords.map(normalizeChord));
}

function normalizeAnalysisResult(value: unknown): AnalysisResult {
  assertAuthorityPathRuntime("authority.validator.theory-response-normalization", "production");
  if (!isRecord(value)) {
    throw new ApiRouteError("Invalid analyze response from theory.py", 500);
  }

  const normalized = {
    key: typeof value.key === "string" ? value.key : "unknown",
    timeSignature: typeof value.timeSignature === "string" ? value.timeSignature : "unknown",
    voices: Array.isArray(value.voices) ? value.voices : [],
    chords: Array.isArray(value.chords) ? value.chords.map(normalizeChord) : [],
    events: value.events,
  };

  return Value.Decode(AnalysisResultSchema, normalized);
}

function normalizeLintResult(
  value: unknown,
  rules: LintParams["rules"]
): { violations: LintViolation[] } {
  assertAuthorityPathRuntime("authority.validator.theory-response-normalization", "production");
  const { violations } = Value.Decode(LintResultSchema, value);
  if (!rules || rules.includes("all")) return { violations };
  const requested = new Set<string>(rules);
  return { violations: violations.filter((violation) => requested.has(violation.type)) };
}

function normalizeChord(value: unknown): ChordAnalysis {
  assertAuthorityPathRuntime("authority.validator.theory-response-normalization", "production");
  if (!isRecord(value)) {
    throw new ApiRouteError("Invalid chord entry from theory.py", 500);
  }

  return Value.Decode(ChordAnalysisSchema, {
    bar: value.bar,
    beat: value.beat,
    duration: value.duration,
    pitches: value.pitches,
    chord: stringProperty(value, "chord") ?? stringProperty(value, "name"),
    romanNumeral: stringProperty(value, "romanNumeral") ?? stringProperty(value, "roman"),
  });
}

function parseTheoryError(stderr: string): string | undefined {
  const trimmed = stderr.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (isRecord(parsed) && typeof parsed.error === "string" && parsed.error.length > 0) {
      return parsed.error;
    }
  } catch {
    // Fall back to raw stderr below.
  }

  return trimmed;
}

function stringProperty(value: Record<string, unknown>, key: string): string | undefined {
  const property = value[key];
  return typeof property === "string" ? property : undefined;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }

  if (typeof error === "string" && error.length > 0) {
    return error;
  }

  return "unknown error";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
