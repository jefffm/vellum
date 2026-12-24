import type { AgentMessage } from "@mariozechner/pi-agent-core";
import { Value } from "@sinclair/typebox/value";
import { loadBrowserProfile } from "./lib/browser-profiles.js";
import { InstrumentModel } from "./lib/instrument-model.js";
import {
  EngraveParamsSchema,
  type EngraveParams,
  type ChordEvent,
  type EngraveMusicEvent,
} from "./lib/engrave-schema.js";
import type { FingeringMode } from "./lib/lute-hands.js";
import { mountSafeNotationSvg } from "./artifact-preview.js";
import { baroqueLuteInstanceForDigest } from "./lib/instrument-instance.js";
import { compileTool, engraveTool } from "./server-tools.js";

// The compile event still has the reference before prepareArguments expands it.
// Look up that exact engraving, even if the agent created several alternatives.
export function luteEngraving(args: unknown, messages: AgentMessage[]): EngraveParams | undefined {
  if (!args || typeof args !== "object" || !("source" in args)) return;
  if (typeof args.source !== "string" || !args.source.startsWith("engrave:")) return;
  const id = args.source.slice("engrave:".length);
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const call of message.content) {
      if (call.type !== "toolCall" || call.name !== "engrave" || call.id !== id) continue;
      const params = call.arguments;
      if (params.instrument === "baroque-lute-13" && Value.Check(EngraveParamsSchema, params))
        return params;
    }
  }
}

const labels = { clean: "Clean", editorial: "Editorial", study: "Study" };

// Only the independent comparison of a saved arrangement can reopen its
// upper-course assignments. Keep all basses, rhythm, ties and event IDs.
export function weissComparison(params: EngraveParams): EngraveParams {
  const model = InstrumentModel.fromProfile(
    loadBrowserProfile(params.instrument),
    params.instrument_instance_digest
      ? baroqueLuteInstanceForDigest(
          params.diapason_scheme ?? "d_minor",
          params.instrument_instance_digest
        )
      : undefined
  );
  function flexible(member: ChordEvent["positions"][number]) {
    if (
      member.input !== "position" ||
      model.isDiapason(member.course) ||
      member.left ||
      member.right
    )
      return member;
    const { course, fret, ...rest } = member;
    return { ...rest, input: "pitch" as const, pitch: model.soundingPitch(course, fret) };
  }
  function convert(event: EngraveMusicEvent): EngraveMusicEvent {
    if (event.type === "chord") return { ...event, positions: event.positions.map(flexible) };
    if (
      event.type === "note" &&
      event.input === "position" &&
      !model.isDiapason(event.course) &&
      !event.left &&
      !event.right
    ) {
      const { course, fret, ...rest } = event;
      return { ...rest, input: "pitch", pitch: model.soundingPitch(course, fret) };
    }
    return event;
  }
  return {
    ...params,
    placement: "weiss",
    bars: params.bars.map((bar) => ({ ...bar, events: bar.events.map(convert) })),
  };
}

export function mountFingeringControls(panel: HTMLElement, params: EngraveParams) {
  const header = panel.querySelector<HTMLElement>(".artifact-preview-header");
  const content = panel.querySelector<HTMLElement>(".artifact-preview-content");
  if (!header || !content) return;

  const row = document.createElement("div");
  row.className = "fingering-preview";
  row.innerHTML = `
    <label>Fingering
      <select data-fingering-mode>
        <option value="clean">Clean</option>
        <option value="editorial">Editorial</option>
        <option value="study">Study</option>
      </select>
    </label>
    <details>
      <summary>Fingering key</summary>
      <p>Clean hides the marks. Editorial highlights fingering choices. Study shows both hands.</p>
      <p>Beside the fret, <b>1–4</b> mark left fingers from index to little finger.
        Italic <i>p i m a</i> mark the right thumb, index, middle and ring fingers.</p>
      <p><b>pos.</b> gives the hand position. <b>barré</b> gives the fret, courses and finger.
        <b>c3 1→2</b> means switch from finger 1 to 2 on course 3 without replucking.</p>
      <p><b>prep p</b> means place the thumb on the indicated course.
        <b>hold</b> and <b>damp</b> name the courses to sustain or silence.
        Play a <b>slur</b> with the left hand. Follow the course order shown for <b>roll</b> and <b>broken</b>.</p>
    </details>
    <span role="status" data-fingering-status></span>
  `;
  const select = row.querySelector<HTMLSelectElement>("[data-fingering-mode]")!;
  const status = row.querySelector<HTMLElement>("[data-fingering-status]")!;
  let shown = params.fingering ?? "clean";
  let request: AbortController | undefined;
  select.value = shown;
  header.append(row);

  const refresh = async () => {
    if (select.disabled) return;
    request?.abort();
    const fingering = select.value as FingeringMode;
    status.textContent = "";
    if (fingering === shown) return;

    request = new AbortController();
    const { signal } = request;
    status.textContent = `Rendering ${labels[fingering]}…`;
    try {
      const engraving = await engraveTool.execute("preview", { ...params, fingering }, signal);
      if (signal.aborted) return;
      if (!engraving.details?.source) throw new Error("Engraving failed");
      const { details } = await compileTool.execute(
        "preview",
        { source: engraving.details.source, format: "svg" },
        signal
      );
      if (signal.aborted) return;
      if (!details?.svg || details.errors.length) throw new Error("Compilation failed");

      // Keep the viewport, zoom and keyboard focus intact.
      mountSafeNotationSvg(content, details.svg);
      shown = fingering;
      status.textContent = "";
    } catch {
      if (signal.aborted) return;
      select.value = shown;
      status.textContent = `Couldn’t render ${labels[fingering]}. Showing ${labels[shown]}.`;
    }
  };
  select.addEventListener("change", refresh);

  // A new agent compile takes precedence. If it fails, this score remains usable.
  return (busy: boolean) => {
    select.disabled = busy;
    if (busy) {
      request?.abort();
      select.value = shown;
      status.textContent = "";
    }
  };
}
