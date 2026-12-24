import type { EngraveKey, EngraveMusicEvent, EngraveParams } from "./engrave-schema.js";
import type { FingeringEvent } from "./lute-hands.js";
import type { Rational, ArrangementEvent } from "./music-domain.js";
import { addDurations, parseLilyPondDuration } from "./music-utils.js";
import { noteToMidi, PITCH_TO_LILYPOND } from "./pitch.js";

export type LuteForm = {
  sectionLabel?: string;
  sectionEnd?: boolean;
  returnAfter?: boolean;
};

export type LutePhrase = {
  first: number;
  last: number;
  startBar: number;
  endBar: number;
  kind: "phrase" | "section" | "return" | "final";
  label?: string;
  repeatOf?: number;
  cadence: string;
  detail: string;
};

// A Weiss or shape preview can move a voice to a different course. Follow
// the member's index in the stored chord, which survives either preview.
export function luteMelodyIndex(
  event: EngraveMusicEvent,
  hand: FingeringEvent,
  arranged?: ArrangementEvent
): number {
  if (event.type === "note") return event.role && event.role !== "melody" ? -1 : 0;
  if (event.type !== "chord" || event.positions.length !== hand.notes.length) return -1;
  const explicit = event.positions.findIndex((p) => p.role === "melody");
  if (explicit >= 0) return explicit;
  const voice = arranged?.voiceConstituents?.find((v) => v.role === "principal_voice");
  if (!voice || arranged?.positions.length !== hand.notes.length) return -1;
  return arranged.positions.findIndex(
    (p) => p.course === voice.position.course && p.fret === voice.position.fret
  );
}

type Slice = {
  index: number;
  hand: FingeringEvent;
  melody: number;
  duration?: Rational;
  onset?: Rational;
  bass?: FingeringEvent["notes"][number];
};

function sliceAt(
  index: number,
  hand: FingeringEvent,
  event: EngraveMusicEvent,
  arranged?: ArrangementEvent
): Slice {
  const melody = luteMelodyIndex(event, hand, arranged);
  let duration = arranged?.duration;
  if (!duration && !event.tuplet_start) {
    // Standalone projected parts need not carry canonical arrangement IDs.
    // If their written token is not exact, withhold the repeat claim.
    try {
      duration = parseLilyPondDuration(event.duration).quarters;
    } catch {
      duration = undefined;
    }
  }
  const marked = event.type === "chord" ? event.positions.findIndex((p) => p.role === "bass") : -1;
  // A single note has no independently evidenced bass line. Include a
  // sounding hold when finding the lowest pitch of a polyphonic grip.
  const lowest = hand.notes.reduce(
    (i, n, j) => (noteToMidi(n.pitch) < noteToMidi(hand.notes[i].pitch) ? j : i),
    0
  );
  const bass =
    marked >= 0
      ? hand.notes[marked]
      : hand.notes.length > 1 && lowest !== melody
        ? hand.notes[lowest]
        : undefined;
  return { index, hand, melody, duration, onset: arranged?.onset, bass };
}

// A new inner attack can divide an otherwise unchanged melodic note.
// Collapse held slices before comparing melodic pitches and durations.
function melodicBars(slices: Slice[]): string[] | undefined {
  const bars: { pitch: number; duration: Rational; onset?: Rational }[][] = [];
  let previousBar: number | undefined;
  for (const { hand, melody, duration, onset } of slices) {
    if (melody < 0 || !duration) return;
    const note = hand.notes[melody];
    if (previousBar !== hand.bar) bars.push([]);
    const bar = bars.at(-1)!;
    const previous = bar.at(-1);
    if (note.held && previous) {
      previous.duration = addDurations(
        { quarters: previous.duration },
        { quarters: duration }
      ).quarters;
    } else bar.push({ pitch: noteToMidi(note.pitch), duration, onset });
    previousBar = hand.bar;
  }
  return bars.map((bar) => JSON.stringify(bar));
}

function pitchName(pitch: string) {
  return pitch
    .replace(/-?\d+$/, "")
    .replace("b", "♭")
    .replace("#", "♯");
}

function cadence(slices: Slice[], key?: EngraveKey) {
  const last = slices.at(-1)!;
  const goal = last.bass;
  if (!goal)
    return { cadence: "Melodic ending", detail: "There is no separate bass at the close." };

  // If the bass has already arrived, use the harmony just before its
  // attack, not the last melodic note played over that same held course.
  let arrival = slices.length - 1;
  while (arrival > 0 && slices[arrival].bass?.held) arrival--;
  const before = slices[arrival - 1];
  const prior = before?.bass;
  const to = pitchName(goal.pitch);
  if (!prior) return { cadence: to + " bass", detail: "No preceding bass movement is available." };
  const from = pitchName(prior.pitch);
  const start = noteToMidi(prior.pitch);
  const end = noteToMidi(goal.pitch);
  const motion = ((start % 12) - (end % 12) + 12) % 12;
  const intervals = new Set(
    before.hand.notes.map((n) => ((noteToMidi(n.pitch) % 12) - (start % 12) + 12) % 12)
  );
  const bass = from + " → " + to;
  const tonic = Object.keys(PITCH_TO_LILYPOND).find((k) => PITCH_TO_LILYPOND[k] === key?.tonic);
  const relative =
    tonic && key?.mode === "minor" && (noteToMidi(tonic + "4") + 3) % 12 === end % 12;
  const home = tonic && noteToMidi(tonic + "4") % 12 === end % 12;
  const tonal = key?.mode === "major" || key?.mode === "minor";
  if (motion === 7 && tonal && (home || relative)) {
    const third = intervals.has(4);
    const open = intervals.size === 2 && intervals.has(7);
    return {
      cadence: "Dominant bass · " + bass,
      detail: third
        ? "The approach includes the leading tone into " + to + "."
        : open
          ? "An open fifth over " + from + " leaves the leading tone unstated."
          : "The approach to " + to + " lacks a leading tone in this reading.",
    };
  }
  if (motion === 5 && tonal && (home || relative)) {
    return {
      cadence: "Plagal bass · " + bass,
      detail: relative
        ? "The bass suggests a local close in the relative major."
        : "The bass approaches the tonic from the fourth degree.",
    };
  }
  if (motion === 0)
    return {
      cadence: to + " bass",
      detail: start === end ? "The bass stays on the same pitch." : "The bass changes register.",
    };
  return {
    cadence: "Bass · " + bass,
    detail: "The bass moves into " + to + ". The harmonic function is uncertain.",
  };
}

/** Written order only. Delimit phrases by silence and explicit form cues.
 * A section name can suggest a return but cannot authorize a playback jump. */
export function analyzeLutePhrases(
  params: EngraveParams,
  hands: FingeringEvent[],
  events: ArrangementEvent[],
  form: LuteForm[] = []
): LutePhrase[] {
  const arranged = new Map(events.map((e) => [e.id, e]));
  const phrases: LutePhrase[] = [];
  const heard: { endBar: number; bars: string[] }[] = [];
  const lastSound = hands.reduce((last, h, i) => (h.notes.length ? i : last), -1);
  let key = params.key;
  let label: string | undefined;
  let slices: Slice[] = [];
  let rest = false;

  function close(boundary: LutePhrase["kind"]) {
    rest = false;
    if (!slices.length) return;
    const first = slices[0],
      last = slices.at(-1)!;
    const terminal = last.index === lastSound;
    const writtenReturn = boundary === "return";
    const link = terminal && /\binterlude\b/i.test(label ?? "");
    const kind = writtenReturn || link ? "return" : terminal ? "final" : boundary;
    const { cadence: summary, detail } = cadence(slices, key);
    const phrase: LutePhrase = {
      first: first.index,
      last: last.index,
      startBar: first.hand.bar,
      endBar: last.hand.bar,
      kind,
      ...(label ? { label } : {}),
      cadence: summary,
      detail:
        detail +
        (writtenReturn
          ? " The score marks a return."
          : link
            ? " The interlude may lead back. No repeat is marked."
            : ""),
    };
    const bars = melodicBars(slices);
    if (bars) {
      // A lead-in before an earlier statement may be absent on its return.
      // Match every bar in this phrase against the end of the earlier one.
      const earlier = heard.find((prev) =>
        bars.every((bar, i) => bar === prev.bars.at(i - bars.length))
      );
      if (earlier) phrase.repeatOf = earlier.endBar - bars.length + 1;
      heard.push({ endBar: phrase.endBar, bars });
    }
    phrases.push(phrase);
    slices = [];
  }

  let index = 0;
  for (const [i, bar] of params.bars.entries()) {
    const marking = form[i];
    if (marking?.sectionLabel) {
      close("section");
      label = marking.sectionLabel;
    }
    if (rest && bar.key) close("phrase");
    key = bar.key ?? key;
    for (const event of bar.events) {
      const hand = hands[index];
      if (!hand || hand.bar !== i + 1) return [];
      if (!hand.notes.length) rest = true;
      else {
        if (rest) close("phrase");
        const source =
          "event_id" in event && event.event_id ? arranged.get(event.event_id) : undefined;
        slices.push(sliceAt(index, hand, event, source));
      }
      index++;
    }
    if (marking?.returnAfter || marking?.sectionEnd) {
      close(marking.returnAfter ? "return" : "section");
      label = undefined;
    }
  }
  close("final");
  return index === hands.length ? phrases : [];
}
