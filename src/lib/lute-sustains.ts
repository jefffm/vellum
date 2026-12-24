import {
  addRational,
  compareRational,
  type ArrangementScore,
  type Rational,
} from "./music-domain.js";

type Sustain = { tie?: boolean; held?: boolean; duration?: Rational };
export type CourseSustains = Map<number, Sustain>;

// The arranger records a voice constituent once at its attack, but includes its
// position in every grip it sounds through. Those grips share one pluck.
export function luteSustains(arrangement: ArrangementScore): Map<string, CourseSustains> {
  const result = new Map<string, CourseSustains>();
  if (arrangement.targetConfiguration?.instrumentId !== "baroque-lute-13") return result;

  function mark(id: string, course: number): Sustain {
    const courses = result.get(id) ?? new Map<number, Sustain>();
    result.set(id, courses);
    const sustain = courses.get(course) ?? {};
    courses.set(course, sustain);
    return sustain;
  }

  const { events } = arrangement;
  for (const [index, attack] of events.entries()) {
    for (const voice of attack.voiceConstituents ?? []) {
      if (voice.role !== "source_voice" || compareRational(voice.duration, attack.duration) <= 0)
        continue;
      const { course, fret } = voice.position;
      let duration = attack.duration;
      for (let j = index + 1; j < events.length; j++) {
        const next = events[j]!;
        if (
          next.measureId !== attack.measureId ||
          next.type === "rest" ||
          compareRational(addRational(attack.onset, duration), next.onset) !== 0 ||
          !next.sourceEventIds.includes(voice.sourceEventId) ||
          !next.positions.some((pos) => pos.course === course && pos.fret === fret) ||
          next.voiceConstituents?.some((v) => v.position.course === course)
        )
          break;
        duration = addRational(duration, next.duration);
        if (compareRational(duration, voice.duration) > 0) break;
        mark(events[j - 1]!.id, course).tie = true;
        mark(next.id, course).held = true;
        mark(attack.id, course).duration = duration;
        if (compareRational(duration, voice.duration) === 0) break;
      }
    }
  }
  return result;
}
