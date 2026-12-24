import type { EngraveMusicEvent } from "./engrave-schema.js";
import type { FingeringEvent, FingeredNote } from "./lute-hands.js";
import type { InstrumentModel } from "./instrument-model.js";
import type { ArrangementEvent } from "./music-domain.js";
import { noteToMidi } from "./pitch.js";
import { luteMelodyIndex, type LutePhrase } from "./lute-phrases.js";
import { weissPhrases } from "./weiss-phrases.js";

export type ReadingCue = {
  index: number;
  name: string;
  sign: string;
  reason: string;
  ornament?: boolean;
};
export const endingNames = {
  phrase: "Phrase",
  section: "Section",
  return: "Return",
  final: "Final",
};
export const endings = {
  phrase: "Release lightly so the next phrase can answer.",
  section: "Give the arrival space before the next section.",
  return: "Keep the pulse moving into the return.",
  final: "Let the last sonority settle before releasing it.",
};

const midi = (n: FingeredNote) => noteToMidi(n.pitch);
const sounding = (hand: FingeringEvent) => hand.notes.filter((n) => !n.held && !n.slur);
const interval = (a: FingeredNote, b: FingeredNote) => Math.abs(midi(a) - midi(b));
const step = (distance: number) => distance === 1 || distance === 2;
const vertical = (h: FingeringEvent) =>
  [...new Set(h.notes.map((n) => midi(n) % 12))].sort((a, b) => a - b).join("/");
const locked = (e: EngraveMusicEvent) =>
  ("ornament" in e && !!e.ornament) || ("left_slur" in e && !!e.left_slur);

// Capacity check only. No auxiliary pitch, duration or fingering is written to
// the arrangement. Reject a finger already occupied by a held voice or barré.
function room(model: InstrumentModel, h: FingeringEvent, n: FingeredNote, direction: 1 | -1) {
  if (
    model.isDiapason(n.course) ||
    !model.isFretted(n.course) ||
    n.held ||
    n.slur ||
    n.substituteFrom ||
    (h.barre && h.barre.from <= n.course && n.course <= h.barre.to)
  )
    return false;
  const fret = n.fret + direction;
  if (fret < 0 || fret > model.maxFrets()) return false;
  const positions = h.notes.map((v) => model.tabPosition(v.course, v === n ? fret : v.fret));
  if (!model.isPlayable(positions).ok) return false;
  if (fret === 0) return true;
  return [1, 2, 3, 4].some(
    (f) =>
      (f - (n.left ?? 0)) * direction > 0 &&
      !h.notes.some(
        (v) =>
          v.left === f || v.substituteFrom === f || (v.left && (v.left - f) * (v.fret - fret) < 0)
      )
  );
}

// A possible suspension needs a prepared voice, an actual change underneath,
// a dissonance and a step down into consonance. A stationary bass is not enough.
function suspension(hands: FingeringEvent[], i: number, last: number) {
  const a = hands[i - 1],
    b = hands[i],
    c = hands[i + 1];
  if (!a || !a.notes.length || i >= last || !c?.notes.length) return;
  const bottom = (h: FingeringEvent) => Math.min(...h.notes.map(midi));
  const consonant = (x: number) => [0, 3, 4, 7, 8, 9].includes(x % 12);
  if (bottom(a) === bottom(b) || bottom(b) !== bottom(c)) return;
  return b.notes.find(
    (n) =>
      n.held &&
      midi(n) > bottom(b) &&
      a.notes.some((p) => p.course === n.course && p.fret === n.fret) &&
      consonant(midi(n) - bottom(a)) &&
      !consonant(midi(n) - bottom(b)) &&
      c.notes.some(
        (v) =>
          !v.held &&
          v.course === n.course &&
          step(midi(n) - midi(v)) &&
          consonant(midi(v) - bottom(c))
      )
  );
}

// Require a complete major or minor triad to count a change of harmony.
// Moving dyads alone cannot establish a harmonic rhythm.
function harmonicRhythm(span: FingeringEvent[]) {
  let prior: string | undefined;
  const changes: string[] = [];
  for (const h of span) {
    const pcs = new Set(h.notes.map((n) => midi(n) % 12));
    const triad =
      pcs.size === 3 &&
      [...pcs].some(
        (root) => pcs.has((root + 7) % 12) && (pcs.has((root + 3) % 12) || pcs.has((root + 4) % 12))
      );
    const current = triad ? vertical(h) : undefined;
    if (current && prior && current !== prior) changes.push(`${h.bar}.${h.event}`);
    prior = current;
  }
  return changes.length
    ? "Complete triads change at these bar and event positions — " + changes.join(", ") + "."
    : "There are no consecutive changes of complete triads to confirm a harmonic rhythm.";
}

export function phraseStudy(
  source: EngraveMusicEvent[],
  hands: FingeringEvent[],
  byId: ReadonlyMap<string, ArrangementEvent>,
  model: InstrumentModel,
  phrase: LutePhrase
) {
  const { first, last, kind } = phrase;
  function melody(i: number) {
    const event = source[i],
      hand = hands[i];
    if (!event || !hand) return;
    return hand.notes[
      luteMelodyIndex(event, hand, event.event_id ? byId.get(event.event_id) : undefined)
    ];
  }
  const span = hands.slice(first, last + 1);
  const attacks = span.map(sounding).filter((a) => a.length > 0);
  const lowerLine = (line: FingeringEvent[]) =>
    line.map((h) => (h.notes.length < 2 ? undefined : Math.min(...h.notes.map(midi))));
  const lows = lowerLine(span);
  const moves = lows.filter(
    (m, i) => m !== undefined && lows[i - 1] !== undefined && m !== lows[i - 1]
  ).length;
  let reprise = "";
  if (phrase.repeatOf) {
    const start = phrase.repeatOf;
    const original = hands.filter(
      (h) => h.bar >= start && h.bar <= start + phrase.endBar - phrase.startBar && h.notes.length
    );
    const fingerprint = (frames: FingeringEvent[], offset: number) =>
      JSON.stringify(
        frames.map((h, i) => [
          h.bar - frames[0].bar,
          h.event,
          source[offset + i].duration,
          h.notes
            .filter((n) => !n.held)
            .map((n) => [n.course, n.fret])
            .sort(),
        ])
      );
    if (original.length)
      reprise =
        fingerprint(span, first) === fingerprint(original, hands.indexOf(original[0]))
          ? "The same courses and frets return. Try a different articulation."
          : "The grips or attack pattern differ. Compare the bass and upper voices.";
  }
  const single = attacks.filter((a) => a.length === 1).length;
  const changes = span.filter((h, i) => i && vertical(h) !== vertical(span[i - 1])).length;
  const moving = span.filter(
    (h, i) => i && h.notes.some((n) => n.held) && sounding(h).length
  ).length;
  const diapasons = attacks.filter((a) => a.some((n) => model.isDiapason(n.course)));
  const alone = diapasons.filter((a) => a.every((n) => model.isDiapason(n.course))).length;
  const texture = `${single} of ${attacks.length} attacks strike one course. ${moving} move against a held voice. The sounding pitch classes change ${changes} ${changes === 1 ? "time" : "times"}.`;
  const motion = lows.some((m) => m !== undefined)
    ? `The lowest sounding pitch changes ${moves} ${moves === 1 ? "time" : "times"} between grips. `
    : "";
  const bass =
    motion +
    (diapasons.length
      ? `There ${diapasons.length === 1 ? "is" : "are"} ${diapasons.length} diapason ${diapasons.length === 1 ? "attack" : "attacks"}, ${alone} without upper courses.`
      : "No diapason attacks in this phrase.");
  const ref = weissPhrases;
  const comparison = `In ${ref.pieces} Haslemere pieces, ${ref.all.single.toLocaleString("en-US")} of ${ref.all.attacks.toLocaleString("en-US")} attacks strike one course. ${ref.all.bassOnly} of ${ref.all.bassOnly + ref.all.bassWithUpper} diapason attacks sound alone.`;
  const closure = `Several courses sound together at ${ref.ordinary.endingsWithChord} of ${ref.ordinary.bars.toLocaleString("en-US")} ordinary bar endings, ${ref.section.endingsWithChord} of ${ref.section.bars} internal double bars and ${ref.final.endingsWithChord} of ${ref.final.bars} written endings.`;
  const repeats = phrase.repeatOf
    ? `In ${ref.changedBassReturns} of ${ref.repeatedBars} repeated upper-course bars the diapason signs differ from the first statement.`
    : "";
  const cues: ReadingCue[] = [];
  const add = (index: number, name: string, sign: string, reason: string, ornament = false) => {
    if (!locked(source[index])) cues.push({ index, name, sign, reason, ornament });
  };
  const final = melody(last);
  const before = last > first ? melody(last - 1) : undefined;
  if (
    before &&
    final &&
    !before.held &&
    !final.held &&
    !locked(source[last]) &&
    !before.slur &&
    !final.slur &&
    step(interval(before, final))
  ) {
    if (
      kind !== "return" &&
      (kind !== "phrase" || phrase.repeatOf) &&
      room(model, hands[last - 1], before, 1)
    ) {
      add(
        last - 1,
        "Tremblement",
        "tr.",
        "A higher finger is available on course " +
          before.course +
          ". Keep the arrival clear. Check the speed by hand.",
        true
      );
    }
    if (
      midi(before) < midi(final) &&
      !hands[last - 1].barre &&
      !hands[last].barre &&
      before.course === final.course &&
      (before.left ?? 0) < (final.left ?? 0)
    ) {
      add(
        last - 1,
        "Port de voix",
        "port",
        "Lean on the written lower approach into " +
          final.pitch +
          " on course " +
          final.course +
          ".",
        true
      );
    }
  }
  for (let i = first; i <= last; i++) {
    const h = hands[i],
      now = melody(i),
      prev = i > first ? melody(i - 1) : undefined;
    const prepared = i > first ? suspension(hands, i, last) : undefined;
    if (prepared)
      add(
        i,
        "Possible suspension",
        "susp.",
        "Course " +
          prepared.course +
          " continues over a moving bass before a step down. Listen to the release."
      );
    const held = h.notes.filter((n) => n.held);
    if (i > first && held.length && sounding(h).length) {
      const courses = held
        .filter((n) =>
          hands[i - 1].notes.some((p) => p.course === n.course && p.fret === n.fret && !p.held)
        )
        .map((n) => n.course);
      if (courses.length)
        add(
          i - 1,
          "Tenue",
          "tenue",
          `Let ${courses.length === 1 ? "course" : "courses"} ${courses.join(", ")} ring under the moving line. Follow the ties in the hand plan.`
        );
    }
    if (!now || now.held || now.slur || model.isDiapason(now.course)) continue;
    if (prev && !prev.held && !prev.slur && !locked(source[i - 1])) {
      if (
        prev.course === now.course &&
        step(midi(prev) - midi(now)) &&
        prev.left &&
        (now.left ?? 0) < prev.left &&
        h.notes.every((n) => n === now || n.held) &&
        !h.barre &&
        !hands[i - 1].barre &&
        !hands[i - 1].notes.some((n) => n !== prev && n.left && n.left === now.left)
      )
        add(
          i,
          "Coulé",
          "coulé",
          `Join the two written notes on course ${now.course}. Check the release with the other fingers held.`,
          true
        );
      if (phrase.repeatOf && midi(prev) === midi(now) && room(model, h, now, -1))
        add(
          i,
          "Pincé",
          "pincé",
          `A lower position is free on course ${now.course}. Compare this repeated note with the first statement.`,
          true
        );
    }
    const plucks = sounding(h);
    if (
      h.attack === "together" &&
      plucks.length > 1 &&
      plucks.every((n) => n.right) &&
      plucks.some((n) => n.right === "p") &&
      ((i === last && (kind === "section" || kind === "final")) ||
        (i === first && !!phrase.repeatOf) ||
        plucks.length > 2)
    ) {
      add(
        i,
        "Spread the grip",
        "spread",
        `Bring out the written voices separately on courses ${plucks
          .map((n) => n.course)
          .sort((a, b) => b - a)
          .join(", ")}. Keep the tune prominent.`
      );
    }
  }
  return {
    cues,
    texture,
    harmony: harmonicRhythm(span),
    bass,
    comparison,
    closure,
    repeats,
    reprise,
  };
}
