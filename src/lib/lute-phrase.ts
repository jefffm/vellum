import type { EngraveParams, EngraveMusicEvent } from "./engrave-schema.js";
import type { InstrumentModel } from "./instrument-model.js";
import type { FingeringEvent, HandNote, LeftShape, RightShape } from "./lute-hands.js";
import { enumerateLeft, leftTransition } from "./lute-left.js";
import { enumerateRight, rightTransition } from "./lute-right.js";
import {
  addDurations,
  durationFromQuarters,
  parseTimeSignature,
  ZERO_DURATION,
} from "./music-utils.js";
import { placement, weissCost, type Placement, type WeissWeights } from "./weiss.js";
import type { Voicing } from "../types.js";

type Frame = {
  bar: number;
  event: number;
  source: EngraveMusicEvent;
  accent: boolean;
  choices: Voicing[];
  ties: number[];
};

type Candidate = {
  left: LeftShape;
  right: RightShape;
  placement?: Placement;
};
type Link = {
  choice: Candidate;
  total: number[];
  previous?: Link;
  held: [number, number][];
};
export class FingeringError extends Error {
  constructor(
    readonly bar: number,
    readonly event: number,
    reason: string
  ) {
    super(`Bar ${bar}, event ${event}: ${reason}`);
  }
}

// The engraver validates these tokens before planning. Arrangement Scores
// also use long denominators and rational multipliers for exact timing.
function quarters(duration: string, tuplet?: EngraveMusicEvent["tuplet_start"]) {
  const [base, scale = "1/1"] = duration.split("*");
  const [numerator, denominator] = scale.split("/").map(Number);
  const [value, ...dots] = base.split(".");
  const divisor = 2 ** dots.length;
  return durationFromQuarters(
    4 * (2 * divisor - 1) * numerator * (tuplet?.normal_notes ?? 1),
    Number(value) * divisor * denominator * (tuplet?.actual_notes ?? 1)
  );
}

function framesFor(params: EngraveParams, voicings: Voicing[][]): Frame[] {
  const frames: Frame[] = [];
  let meter = params.time;
  let tuplet: EngraveMusicEvent["tuplet_start"];
  for (const [b, bar] of params.bars.entries()) {
    meter = bar.time ?? meter;
    const signature = meter ? parseTimeSignature(meter) : undefined;
    // Compound meters group three subdivisions per beat.
    const beat =
      signature &&
      durationFromQuarters(
        4 * (signature.numerator > 3 && signature.numerator % 3 === 0 ? 3 : 1),
        signature.denominator
      ).quarters;
    let onset = ZERO_DURATION;
    if (b === 0 && params.pickup) {
      const pickup = quarters(params.pickup).quarters;
      onset = durationFromQuarters(-pickup.numerator, pickup.denominator);
    }
    for (const [e, source] of bar.events.entries()) {
      const members =
        source.type === "note" ? [source] : source.type === "chord" ? source.positions : [];
      const ties = members.flatMap((member, i) =>
        member.tie || (source.type === "chord" && source.tie) ? [i] : []
      );
      frames.push({
        bar: b + 1,
        event: e + 1,
        source,
        ties,
        accent: beat
          ? (onset.quarters.numerator * beat.denominator) %
              (onset.quarters.denominator * beat.numerator) ===
            0
          : onset.quarters.numerator === 0,
        choices: voicings[frames.length],
      });
      if (source.tuplet_start) tuplet = source.tuplet_start;
      onset = addDurations(onset, quarters(source.duration, tuplet));
      if (source.tuplet_end) tuplet = undefined;
    }
  }
  return frames;
}

function isLeftSlur(frame: Frame) {
  return frame.source.type === "note" && Boolean(frame.source.left_slur);
}

// Ties follow the sounding course, even when the next chord is reordered.
function tiePairs(
  from: HandNote[],
  to: HandNote[],
  ties: number[]
): [number, number][] | undefined {
  const pairs: [number, number][] = [];
  for (const i of ties) {
    const j = to.findIndex((n) => n.course === from[i].course && n.fret === from[i].fret);
    if (j < 0) return;
    pairs.push([i, j]);
  }
  return pairs;
}

function better(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

// Compare lexicographically. The fitted placement cost can influence travel
// and crossings once the bass, grip and plucking priorities are satisfied.
function costs(
  stops: number,
  stretch: number,
  { left, right }: Candidate,
  idiom: number,
  movement: number[] = [],
  pluck: number[] = [],
  lostAnchors = 0
) {
  const [blocked, extension, barres, extraCourses, departure] = left.cost;
  const [substitutions = 0, shift = 0, frets = 0, courses = 0] = movement;
  const [inversions, missedBass, outsideIM, repeated, crossings, accent, thumb] = right.cost.map(
    (local, i) => local + (pluck[i] ?? 0)
  );
  return [
    stops,
    inversions,
    missedBass,
    blocked,
    extension,
    substitutions,
    outsideIM,
    repeated,
    idiom,
    crossings,
    lostAnchors,
    shift,
    accent,
    barres,
    extraCourses,
    departure,
    thumb,
    stretch,
    frets,
    courses,
  ];
}

function lostContacts(previous: LeftShape, next: LeftShape) {
  return previous.notes.filter(
    (note, i) =>
      note.fret &&
      next.notes.some(
        (other, j) =>
          note.course === other.course &&
          note.fret === other.fret &&
          previous.fingers[i] !== next.fingers[j]
      )
  ).length;
}

function* shapesFor(frame: Frame, model: InstrumentModel, openFirst: boolean) {
  const { source, choices } = frame;
  if (source.type === "rest") {
    yield { notes: [] as HandNote[], stops: 0, stretch: 0 };
    return;
  }
  if (source.type !== "note" && source.type !== "chord") return;
  const members = source.type === "note" ? [source] : source.positions;
  let minimumStops: number | undefined;
  for (const shape of choices) {
    const stops = shape.positions.filter((p) => p.quality === "fretted_diapason").length;
    minimumStops ??= stops;
    if (openFirst && stops > minimumStops) break;
    const notes: HandNote[] = shape.positions.map(({ course, fret }, i) => {
      const member = members[i];
      return {
        course,
        fret,
        left: member.left,
        right: member.right,
        role: member.role,
        pitch: member.input === "pitch" ? member.pitch : model.soundingPitch(course, fret),
        ornament: source.type === "note" || member.role === "melody" ? source.ornament : undefined,
      };
    });
    yield { notes, stops, stretch: shape.stretch };
  }
}

function failure(frame: Frame, reason: string): never {
  throw new FingeringError(frame.bar, frame.event, reason);
}

// Dynamic programming across the entire input, including barlines. Paths
// ending on the very same course and hand assignments have the same future.
function solve(
  frames: Frame[],
  model: InstrumentModel,
  openFirst: boolean,
  weights: WeissWeights | null
): Link[] {
  let paths: Link[] = [];
  for (const [index, frame] of frames.entries()) {
    const { source } = frame;
    const attack = source.type === "chord" ? (source.attack ?? "together") : "together";
    const slur = isLeftSlur(frame);
    const previous = frames[index - 1];
    const ties = previous?.ties ?? [];
    if (slur && (previous?.source.type !== "note" || ties.length)) {
      failure(frame, "A left-hand slur needs a preceding untied single note.");
    }
    const next: Link[] = [];
    for (const { notes, stops, stretch } of shapesFor(frame, model, openFirst)) {
      const lefts = enumerateLeft(notes);
      if (!lefts.length) continue;
      // Different parent shapes can tie into different members of a unison.
      const parents = new Map<string, { held: [number, number][]; paths: Link[] }>();
      if (!ties.length) parents.set("", { held: [], paths });
      else
        for (const path of paths) {
          const held = tiePairs(path.choice.left.notes, notes, ties);
          if (!held) continue;
          const key = held.map(([, j]) => j).join(",");
          if (!parents.has(key)) parents.set(key, { held, paths: [] });
          parents.get(key)!.paths.push(path);
        }
      for (const { held, paths: incoming } of parents.values()) {
        const sustained = held.map(([, i]) => i);
        const grip = weights ? placement(notes, sustained) : undefined;
        // All assignments of the same courses share this edge cost.
        const scores = new Map<Placement, number>();
        function score(before?: Placement) {
          if (!weights || !grip) return 0;
          if (!scores.has(before)) scores.set(before, weissCost(weights, before, grip));
          return scores.get(before)!;
        }
        const alternatives = enumerateRight(notes, sustained, attack, frame.accent, slur);
        // Motion cannot improve inversions, missed basses or melody assignment.
        // A locally worse pluck on those criteria cannot win a future transition.
        const rights = alternatives.filter((r) =>
          r.cost.slice(0, 3).every((n, i) => n === alternatives[0].cost[i])
        );
        if (!rights.length) continue;
        for (const left of lefts) {
          const viable = incoming.flatMap((path) => {
            const move = leftTransition(path.choice.left, left, held, slur);
            if (!move) return [];
            const prior = path.choice.left;
            if (
              slur &&
              prior.notes[0].fret &&
              notes[0].fret &&
              Math.abs(prior.notes[0].fret - notes[0].fret) > model.maxStretch()
            )
              return [];
            return [{ path, move, lost: lostContacts(prior, left) }];
          });
          if (index && !viable.length) continue;
          for (const right of rights) {
            const choice = { left, right, placement: grip };
            if (!index) {
              next.push({ choice, total: costs(stops, stretch, choice, score()), held });
              continue;
            }
            let best: Link | undefined;
            for (const { path, move, lost } of viable) {
              const pluck = rightTransition(path.choice.right, right);
              const cost = costs(
                stops,
                stretch,
                choice,
                score(path.choice.placement),
                move,
                pluck,
                lost
              );
              const total = path.total.map((n, i) => n + cost[i]);
              if (!best || better(total, best.total))
                best = { choice, total, previous: path, held };
            }
            if (best) next.push(best);
          }
        }
      }
    }
    if (!next.length) {
      if (ties.length)
        failure(
          frame,
          "A tie must continue on its original course and fret without a new pluck. Check the held fingers."
        );
      if (slur)
        failure(
          frame,
          "A left-hand slur needs a feasible change of fret on the same course without a new pluck."
        );
      if (source.type === "chord" && attack === "together" && source.positions.length > 4)
        failure(
          frame,
          "More simultaneous plucks than available fingers. Specify a roll or broken chord if intended."
        );
      failure(
        frame,
        "No feasible fingering. Check finger choices, open courses, barré clearance and simultaneous attacks."
      );
    }
    paths = next;
  }
  if (!paths.length) return [];
  const result: Link[] = [];
  let best: Link | undefined = paths.reduce((a, b) => (better(b.total, a.total) ? b : a));
  while (best) {
    result.push(best);
    best = best.previous;
  }
  return result.reverse();
}

function annotate(frames: Frame[], path: Link[], model: InstrumentModel): FingeringEvent[] {
  let position: number | undefined;
  const events = path.map(({ choice, held, previous }, i): FingeringEvent => {
    const { left, right } = choice;
    const { bar, event } = frames[i];
    const shift =
      position && left.position && position !== left.position ? left.position : undefined;
    if (left.position) position = left.position;
    if (!left.notes.length) position = undefined;
    const slur = isLeftSlur(frames[i]);
    const notes = left.notes.map((n, j) => {
      const old = held.find(([, k]) => k === j)?.[0];
      const finger = left.fingers[j];
      const pluck = right.fingers[j];
      const from = old !== undefined ? previous?.choice.left.fingers[old] : undefined;
      const substituteFrom = from !== finger ? from : undefined;
      const showLeft = Boolean(
        finger &&
        (n.left ||
          shift ||
          substituteFrom ||
          slur ||
          n.ornament ||
          left.barre ||
          model.isDiapason(n.course) ||
          (frames[i + 1] && isLeftSlur(frames[i + 1])))
      );
      const showRight = Boolean(
        pluck &&
        (n.right ||
          right.attack !== "together" ||
          pluck === "a" ||
          (pluck === "p" && !model.isDiapason(n.course)) ||
          (pluck !== "p" && (model.isDiapason(n.course) || n.role === "bass")))
      );
      return {
        course: n.course,
        fret: n.fret,
        pitch: n.pitch,
        left: finger,
        right: pluck,
        held: old !== undefined,
        slur,
        substituteFrom,
        showLeft,
        showRight,
      };
    });
    return { bar, event, notes, attack: right.attack, barre: left.barre, shift };
  });

  for (const [i, current] of events.entries()) {
    const previous = events[i - 1];
    if (!previous) continue;
    // Use an open course as a window for the left hand to move early.
    if (current.shift && previous.notes.every((n) => n.fret === 0)) {
      previous.shift = current.shift;
      delete current.shift;
    }
    const thumb = current.notes.find((n) => n.right === "p");
    // An adjacent descending rest stroke lands on the old bass. A rise
    // can leave it ringing. Never damp a held or immediately reused course.
    const damp = previous.notes
      .filter(
        (n) =>
          !n.fret &&
          model.isDiapason(n.course) &&
          !current.notes.some((now) => now.course === n.course) &&
          !(thumb && thumb.course === n.course + 1)
      )
      .map((n) => n.course);
    if (damp.length) current.damp = damp;
    // Plant during a real gap, never on a note that still has to ring.
    if (
      thumb &&
      !previous.notes.some((n) => n.right === "p" || n.course === thumb.course) &&
      !previous.damp?.length
    )
      previous.prepare = thumb.course;
  }
  return events;
}

export function planLuteFingering(
  params: EngraveParams,
  model: InstrumentModel,
  voicings: Voicing[][],
  weights: WeissWeights | null
): FingeringEvent[] {
  const frames = framesFor(params, voicings);
  const last = frames.at(-1);
  if (last?.ties.length) failure(last, "A tie needs a continuation in the next event.");
  // First try the exact lower bound for the player's strongest preference.
  // If a lock, tie or slur needs a stopped bass, search the remaining shapes too.
  let path: Link[];
  try {
    path = solve(frames, model, true, weights);
  } catch (error) {
    if (
      !(error instanceof FingeringError) ||
      !frames.some((frame) =>
        frame.choices.some((v) => v.positions.some((pos) => pos.quality === "fretted_diapason"))
      )
    )
      throw error;
    path = solve(frames, model, false, weights);
  }
  return annotate(frames, path, model);
}
