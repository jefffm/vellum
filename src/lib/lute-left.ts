import type { Barre, HandNote, LeftFinger, LeftShape } from "./lute-hands.js";

const fingers: LeftFinger[] = [1, 2, 3, 4];

/**
 * Each finger stops one fret. Keep the input order for matching ties, but search
 * by fret and then from bass to treble so a barré is one contiguous decision.
 * Course and fret availability come from the instrument profile upstream.
 */
export function enumerateLeft(notes: HandNote[]): LeftShape[] {
  if (new Set(notes.map((n) => n.course)).size !== notes.length) return [];
  if (notes.some((n) => n.fret === 0 && n.left !== undefined)) return [];

  const stops = notes
    .map((note, index) => ({ ...note, index }))
    .filter((n) => n.fret > 0)
    .sort((a, b) => a.fret - b.fret || b.course - a.course);
  const assigned: LeftShape["fingers"] = notes.map(() => undefined);
  const result: LeftShape[] = [];

  function search(start: number, barre?: Barre) {
    if (start === stops.length) {
      result.push(scoreShape(notes, [...assigned], barre));
      return;
    }
    const first = stops[start];
    // Interchangeable fingers on a fret normally progress from bass to treble.
    // Keep player-specified exceptions, including independent same-fret stops.
    const pinned = stops.some((s) => s.fret === first.fret && s.left !== undefined);
    for (const finger of fingers) {
      if (assigned.includes(finger)) continue;
      if (stops.some((s) => (s.fret < first.fret || !pinned) && (assigned[s.index] ?? 0) > finger))
        continue;

      let end = start;
      for (; end < stops.length; end++) {
        const last = stops[end];
        if (last.fret !== first.fret || (last.left !== undefined && last.left !== finger)) break;
        if (end > start) {
          if (barre) break;
          const covered = notes.some(
            (n) => n.course > last.course && n.course < first.course && n.fret < first.fret
          );
          if (covered) break;
        }
        assigned[last.index] = finger;
        search(
          end + 1,
          end === start
            ? barre
            : {
                finger,
                fret: first.fret,
                from: last.course,
                to: first.course,
              }
        );
      }
      for (let i = start; i < end; i++) assigned[stops[i].index] = undefined;
    }
  }

  search(0);
  return result.sort((a, b) => {
    for (let i = 0; i < a.cost.length; i++) {
      if (a.cost[i] !== b.cost[i]) return a.cost[i] - b.cost[i];
    }
    return 0;
  });
}

function scoreShape(notes: HandNote[], assigned: LeftShape["fingers"], barre?: Barre): LeftShape {
  // A finger k naturally lies k-1 frets above the index finger. The median
  // minimizes the sum of absolute departures from this relaxed position.
  const free: LeftFinger[] = [];
  const bases: number[] = [];
  let extension = 0;
  for (const finger of fingers) {
    const index = assigned.indexOf(finger);
    if (index === -1) {
      free.push(finger);
      continue;
    }
    const base = notes[index].fret - finger + 1;
    if (bases.length) extension += Math.max(0, base - bases[bases.length - 1]);
    bases.push(base);
  }
  bases.sort((a, b) => a - b);
  const position = bases.length
    ? Math.max(1, bases[Math.floor((bases.length - 1) / 2)])
    : undefined;
  const departure =
    position === undefined ? 0 : bases.reduce((sum, b) => sum + Math.abs(b - position), 0);
  let blocked = 0;
  for (const [i, note] of notes.entries()) {
    if (!note.ornament) continue;
    const finger = assigned[i] ?? 0;
    const upper = free.some((f) => f > finger);
    const lower = note.fret === 1 || free.some((f) => f < finger);
    if (note.ornament === "mordent" ? !lower : !upper || (note.ornament === "turn" && !lower))
      blocked++;
  }
  const extra = barre
    ? barre.to - barre.from + 1 - assigned.filter((f) => f === barre.finger).length
    : 0;
  return {
    notes,
    fingers: assigned,
    barre,
    position,
    cost: [blocked, extension, Number(!!barre), extra, departure],
  };
}

/** A substitution needs a free finger before its old finger can lift. */
function substitutions(
  prev: LeftShape,
  next: LeftShape,
  held: [number, number][]
): number | undefined {
  const changes: [LeftFinger, LeftFinger][] = [];
  for (const [i, j] of held) {
    const a = prev.notes[i];
    const b = next.notes[j];
    if (!a || !b || a.course !== b.course || a.fret !== b.fret) return undefined;
    const from = prev.fingers[i];
    const to = next.fingers[j];
    if (from === to) continue;
    if (!from || !to) return undefined;
    changes.push([from, to]);
  }
  const count = changes.length;
  // Unchanged fingers may extend into the new shape's barré. A cycle of
  // substitutions, in contrast, would require releasing a sustained course.
  while (changes.length) {
    const ready = changes.findIndex(([, to]) => !changes.some(([from]) => to === from));
    if (ready < 0) return undefined;
    changes.splice(ready, 1);
  }
  return count;
}

function contact(shape: LeftShape, finger: LeftFinger): HandNote | undefined {
  if (shape.barre?.finger === finger) {
    // The tip lies at the bass end of a barré irrespective of input order.
    const course = shape.barre.to;
    return shape.notes.find((note) => note.course === course);
  }
  return shape.notes[shape.fingers.indexOf(finger)];
}

/** Lexicographic units: substitutions, shift in frets, finger travel in frets, then in courses. */
export function leftTransition(
  prev: LeftShape,
  next: LeftShape,
  held: [number, number][],
  slur: boolean
): number[] | undefined {
  if (slur) {
    // Explicit single-course hammer-on or pull-off, separate from phrase marks.
    if (prev.notes.length !== 1 || next.notes.length !== 1) return undefined;
    const a = prev.notes[0];
    const b = next.notes[0];
    const fingerDelta = (next.fingers[0] ?? 0) - (prev.fingers[0] ?? 0);
    if (a.course !== b.course || (b.fret - a.fret) * fingerDelta <= 0) return undefined;
  }
  const swaps = substitutions(prev, next, held);
  if (swaps === undefined) return undefined;
  const shift = prev.position && next.position ? Math.abs(next.position - prev.position) : 0;
  let frets = 0;
  let courses = 0;
  for (const finger of fingers) {
    const a = contact(prev, finger);
    const b = contact(next, finger);
    if (a && b) {
      frets += Math.abs(b.fret - a.fret);
      courses += Math.abs(b.course - a.course);
    }
  }
  return [swaps, shift, frets, courses];
}
