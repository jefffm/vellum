import { loadBrowserProfile } from "./lib/browser-profiles.js";
import type { ChordEvent, EngraveMusicEvent, EngraveParams } from "./lib/engrave-schema.js";
import { baroqueLuteInstanceForDigest } from "./lib/instrument-instance.js";
import { InstrumentModel } from "./lib/instrument-model.js";
import type { FingeringEvent } from "./lib/lute-hands.js";
import { FingeringError, planLuteFingering } from "./lib/lute-phrase.js";
import { noteToMidi } from "./lib/pitch.js";
import { weissWeights } from "./lib/weiss-weights.js";
import type { TabPosition, Voicing } from "./types.js";
import "./lute-alternatives.css";

type Member = ChordEvent["positions"][number];
type Options = {
  /** A saved Arrangement Score contains generated positions even for unpinned notes. */
  saved?: boolean;
  /** Zero-based indices of members fixed by the player. */
  locked?: readonly number[];
};

function members(event: EngraveMusicEvent): Member[] {
  return event.type === "note" ? [event] : event.type === "chord" ? event.positions : [];
}

function place(member: Member, { course, fret }: TabPosition) {
  if (member.input === "position") return { ...member, course, fret };
  const { pitch: _, ...fields } = member;
  return { ...fields, input: "position" as const, course, fret };
}

function withPositions(
  params: EngraveParams,
  bar: number,
  event: number,
  shape: Voicing
): EngraveParams {
  const bars = params.bars.slice();
  const events = bars[bar].events.slice();
  const selected = events[event];
  if (selected.type === "note") {
    // Keep the event ID, notation and all hand instructions.
    const { course, fret } = shape.positions[0];
    if (selected.input === "position") events[event] = { ...selected, course, fret };
    else {
      const { pitch: _, ...fields } = selected;
      events[event] = { ...fields, input: "position", course, fret };
    }
  } else if (selected.type === "chord") {
    events[event] = {
      ...selected,
      positions: selected.positions.map((member, i) => place(member, shape.positions[i])),
    };
  }
  bars[bar] = { ...bars[bar], events };
  return { ...params, bars };
}

function upperCourse(event: EngraveMusicEvent, grip: FingeringEvent) {
  const melody = members(event).findIndex((n) => n.role === "melody");
  if (melody >= 0) return grip.notes[melody].course;
  return grip.notes.reduce((a, b) => (noteToMidi(a.pitch) >= noteToMidi(b.pitch) ? a : b)).course;
}

function describe(
  events: EngraveMusicEvent[],
  plan: FingeringEvent[],
  index: number,
  model: InstrumentModel
) {
  const grip = plan[index];
  const next = plan[index + 1];
  const stopped = grip.notes.filter((n) => n.fret);
  const frets = stopped.map((n) => n.fret);
  const span = frets.length > 1 && Math.max(...frets) - Math.min(...frets);
  const mm = model.stoppedReachMillimeters(stopped.map((n) => model.tabPosition(n.course, n.fret)));
  const reach = !frets.length
    ? "All open"
    : !span
      ? `Fret ${frets[0]}`
      : `Frets ${Math.min(...frets)}–${Math.max(...frets)}${mm === undefined ? "" : " · " + Math.round(mm) + " mm"}`;
  const hold = grip.notes.filter(
    (n) => n.held || next?.notes.some((m) => m.held && m.course === n.course)
  );
  const free = grip.notes.filter(
    (n) =>
      n.fret === 0 &&
      !next?.notes.some((m) => m.course === n.course) &&
      !next?.damp?.includes(n.course) &&
      !next?.notes.some((m) => m.right === "p" && m.course === n.course + 1)
  );
  const courses = (notes: FingeringEvent["notes"]) => notes.map((n) => "c" + n.course).join(", ");
  const sustain = hold.length
    ? "Hold " + courses(hold)
    : next && !next.notes.length
      ? "Rest follows"
      : free.length
        ? courses(free) + " can ring"
        : grip.notes.some((n) => !n.fret)
          ? "Stop at next attack"
          : "Keep fingers down";
  const line = [index - 1, index, index + 1]
    .filter((i) => plan[i]?.notes.length)
    .map((i) => "c" + upperCourse(events[i], plan[i]))
    .join(" → ");
  const motion = [line, grip.shift && "shift to " + grip.shift].filter(Boolean).join(" · ");
  return { reach, sustain, motion };
}

export function luteAlternatives(
  params: EngraveParams,
  barIndex: number,
  eventIndex: number,
  options: Options = {}
) {
  const event = params.bars[barIndex]?.events[eventIndex];
  if (
    params.instrument !== "baroque-lute-13" ||
    (event?.type !== "note" && event?.type !== "chord")
  )
    return;
  const instance = params.instrument_instance_digest
    ? baroqueLuteInstanceForDigest(
        params.diapason_scheme ?? "d_minor",
        params.instrument_instance_digest
      )
    : undefined;
  const model = InstrumentModel.fromProfile(loadBrowserProfile(params.instrument), instance);
  if (params.diapason_scheme) model.setDiapasonScheme(params.diapason_scheme);
  const events = params.bars.flatMap((b) => b.events);
  const index = params.bars
    .slice(0, barIndex)
    .reduce((count, b) => count + b.events.length, eventIndex);
  const choices = events.map((e) =>
    model.voicingsForPositions(
      members(e).map((n) =>
        n.input === "pitch"
          ? model.positionsForPitch(n.pitch)
          : [model.tabPosition(n.course, n.fret)]
      )
    )
  );
  const weights = params.placement === "weiss" ? weissWeights : null;
  const original = planLuteFingering(params, model, choices, weights);
  const current = original[index].notes;
  const candidates = members(event).map((n, i) => {
    const p = current[i];
    const fixed =
      options.locked?.includes(i) ||
      p.held ||
      n.tie ||
      event.tie ||
      p.slur ||
      original[index + 1]?.notes.some((note) => note.slur) ||
      (n.input === "position" && (!options.saved || n.left || n.right));
    // Never introduce a stopped diapason for color. A bass already needed by
    // the phrase remains available, with its original tuning and course.
    if (fixed || model.isDiapason(p.course)) return [model.tabPosition(p.course, p.fret)];
    return model.positionsForPitch(p.pitch).filter((pos) => pos.quality !== "fretted_diapason");
  });

  const variant = (params: EngraveParams, plan: FingeringEvent[]) => ({
    params,
    notes: plan[index].notes,
    ...describe(events, plan, index, model),
  });
  const shapes = [variant(params, original)];
  for (const shape of model.voicingsForPositions(candidates)) {
    if (shape.positions.every((p, i) => p.course === current[i].course)) continue;
    const changed = withPositions(params, barIndex, eventIndex, shape);
    // Reuse the exact phrase search for cross-bar ties, finger locks,
    // substitutions, plucking order, slurs and hand movement.
    const constrained = choices.slice();
    constrained[index] = [shape];
    try {
      const plan = planLuteFingering(changed, model, constrained, weights);
      shapes.push(variant(changed, plan));
    } catch (error) {
      if (!(error instanceof FingeringError)) throw error;
    }
  }
  return { model, shapes };
}

function board(doc: Document, model: InstrumentModel, notes: FingeringEvent["notes"]) {
  const neck = doc.createElement("span");
  neck.className = "lute-neck";
  neck.setAttribute("aria-hidden", "true");
  neck.style.setProperty("--courses", String(model.courseCount()));
  function mark(column: number, row: number, label: string, type: string) {
    const cell = doc.createElement("span");
    cell.className = type;
    cell.style.gridColumn = String(column + 1);
    cell.style.gridRow = String(row + 1);
    cell.textContent = label;
    neck.append(cell);
    return cell;
  }
  for (let c = 1; c <= model.courseCount(); c++) {
    mark(c, 0, String(c), "lute-course");
    const string = mark(c, 1, "", "lute-string");
    string.style.gridRowEnd = String(model.maxFrets() + 3);
    if (model.isDiapason(c)) string.classList.add("lute-bass");
  }
  for (let f = 0; f <= model.maxFrets(); f++) {
    mark(0, f + 1, String(f), "lute-fret");
    const line = mark(1, f + 1, "", f === 0 ? "lute-wire lute-nut" : "lute-wire");
    line.style.gridColumnEnd = String(model.frettedCourseCount() + 2);
  }
  for (const n of notes)
    mark(n.course, n.fret + 1, n.left?.toString() ?? "", n.fret ? "lute-stop" : "lute-open");
  return neck;
}

export function mountLuteAlternatives(
  host: HTMLElement,
  params: EngraveParams,
  barIndex: number,
  eventIndex: number,
  onPreview: (next: EngraveParams) => void,
  options: Options = {}
) {
  const doc = host.ownerDocument;
  host.replaceChildren();
  host.classList.add("lute-alternatives");
  let result: ReturnType<typeof luteAlternatives>;
  try {
    result = luteAlternatives(params, barIndex, eventIndex, options);
  } catch (error) {
    host.textContent =
      error instanceof Error ? error.message : "Cannot compare fingerings for this tuning.";
    return;
  }
  if (!result) {
    host.textContent = "Select a note or chord to compare fingerings.";
    return;
  }
  const { model, shapes } = result;
  const hint = doc.createElement("p");
  hint.textContent =
    shapes.length > 1
      ? "Same pitches · Courses across, frets down · ○ Open · Numbers show left fingers"
      : "This is the only available shape with the current tuning, holds and locks.";
  const group = doc.createElement("div");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Compare lute fingerings");
  group.className = "lute-shapes";
  for (const [i, shape] of shapes.entries()) {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "lute-shape";
    button.setAttribute("aria-pressed", String(i === 0));
    button.dataset.luteShape = String(i);
    const title = doc.createElement("strong");
    title.textContent = i ? "Alternative " + i : options.saved ? "Saved shape" : "Current shape";
    const pitches = doc.createElement("span");
    pitches.textContent = shape.notes
      .map((n) => n.pitch + " · c" + n.course + " " + (n.fret ? "f" + n.fret : "open"))
      .join("   ");
    pitches.className = "lute-positions";
    button.append(title, board(doc, model, shape.notes), pitches);
    for (const [label, value] of [
      ["Reach", shape.reach],
      ["Sustain", shape.sustain],
      ["Top line", shape.motion],
    ]) {
      const line = doc.createElement("span");
      line.className = "lute-effect";
      const name = doc.createElement("span");
      name.textContent = label;
      line.append(name, value);
      button.append(line);
    }
    button.addEventListener("click", () => {
      group.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-pressed", "true");
      onPreview(shape.params);
    });
    group.append(button);
  }
  host.append(hint, group);
}
