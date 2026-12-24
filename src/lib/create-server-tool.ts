import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";
import type { Static, TSchema } from "@sinclair/typebox";
import { errorMessage } from "./errors.js";
import { isApiFailure, isApiSuccess } from "./api-contract.js";
import { toolError, toolResult } from "./tool-helpers.js";

export type CreateServerToolConfig<TParams extends TSchema, TDetails> = {
  name: string;
  label?: string;
  description: string;
  parameters: TParams;
  endpoint: string;
  formatContent: (response: TDetails, toolCallId: string) => string;
  formatDetails?: (response: TDetails) => TDetails;
};

type Unwrapped<T> = { ok: true; data: T } | { ok: false; error: string };

export function createServerTool<TParams extends TSchema, TDetails>(
  config: CreateServerToolConfig<TParams, TDetails>
): AgentTool<TParams, TDetails> {
  return {
    name: config.name,
    label: config.label ?? config.name,
    description: config.description,
    parameters: config.parameters,
    execute: async (
      toolCallId: string,
      params: Static<TParams>,
      signal?: AbortSignal
    ): Promise<AgentToolResult<TDetails>> => {
      let response: Response;

      try {
        response = await fetch(config.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(params),
          signal,
        });
      } catch (error) {
        if (isAbortError(error) || signal?.aborted) {
          throw error;
        }

        return toolError<TDetails>(errorMessage(error));
      }

      const body = await parseJson(response);

      if (!response.ok) {
        return toolError<TDetails>(httpErrorMessage(response, body));
      }

      const unwrapped = unwrapEnvelope<TDetails>(body);

      if (!unwrapped.ok) {
        return toolError<TDetails>(unwrapped.error);
      }

      const details = config.formatDetails ? config.formatDetails(unwrapped.data) : unwrapped.data;

      return toolResult(config.formatContent(details, toolCallId), details);
    },
  };
}

async function parseJson(response: Response): Promise<unknown> {
  const text = await response.text();

  if (text.length === 0) {
    return undefined;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function unwrapEnvelope<T>(body: unknown): Unwrapped<T> {
  if (isApiSuccess<T>(body)) return { ok: true, data: body.data };
  if (isApiFailure(body)) return { ok: false, error: body.error.message };
  if (isRecord(body) && body.ok === false) return { ok: false, error: "Server error" };

  return { ok: true, data: body as T };
}

function httpErrorMessage(response: Response, body: unknown): string {
  if (isApiFailure(body)) return body.error.message;

  if (typeof body === "string" && body.length > 0) {
    return body;
  }

  return `HTTP ${response.status} ${response.statusText}`.trim();
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
