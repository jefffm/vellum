import type { Attack, HandNote, RightFinger, RightShape } from "./lute-hands.js";

// Thumb outside, from the bass side of the hand towards the treble.
const fingers: RightFinger[] = ["p", "i", "m", "a"];
const fingerOrder = { p: 0, i: 1, m: 2, a: 3 };

// In lexicographic order. Shape and transition costs have the same units.
enum Cost {
  Inversions,
  MissedBass,
  MelodyOutsideIM,
  Repetitions,
  Crossings,
  AccentMismatch,
  ThumbTravel,
}

function compare(a: RightShape, b: RightShape): number {
  for (let i = 0; i < a.cost.length; i++) {
    const delta = a.cost[i] - b.cost[i];
    if (delta) return delta;
  }
  return 0;
}

function inverted(a: number, f: RightFinger, b: number, g: RightFinger): boolean {
  return (a - b) * (fingerOrder[f] - fingerOrder[g]) > 0;
}

function countMotion(cost: number[], a: number, f: RightFinger, b: number, g: RightFinger) {
  if (f === g && f !== "p") cost[Cost.Repetitions]++;
  if (inverted(a, f, b, g)) cost[Cost.Crossings]++;
}

/** Only the explicitly attacked notes consume a right-hand finger. */
export function enumerateRight(
  notes: HandNote[],
  held: number[],
  attack: Attack,
  accent: boolean,
  slur: boolean
): RightShape[] {
  const active = notes.map((_, i) => i).filter((i) => !held.includes(i));
  if (held.some((i) => notes[i].right)) return [];
  if (slur && (active.length !== 1 || notes[active[0]].right)) return [];
  if (attack === "together" && active.length > fingers.length) return [];

  let shapes: RightShape[] = [
    {
      notes,
      attack,
      fingers: Array(notes.length).fill(undefined),
      cost: [0, 0, 0, 0, 0, 0, 0],
    },
  ];
  if (slur || !active.length) return shapes;

  // An explicit role follows the line, even if the bass has moved up to course 2.
  // In the absence of a role, prefer the thumb on the bass side of a chord or
  // on a solo diapason (baroque-lute-13.yaml, diapason_start).
  const hasBass = notes.some((note) => note.role === "bass");
  const hasMelody = notes.some((note) => note.role === "melody");
  const lowest = Math.max(...notes.map((note) => note.course));
  const highest = Math.min(...notes.map((note) => note.course));
  for (const [step, i] of active.entries()) {
    const { course, role, right } = notes[i];
    const bass =
      role === "bass" ||
      (!role && !hasBass && course === lowest && (notes.length > 1 || course >= 7));
    const melody = role === "melody" || (!role && !hasMelody && course === highest && !bass);
    const next: RightShape[] = [];
    const spread = new Map<string, RightShape>();
    for (const shape of shapes) {
      for (const finger of fingers) {
        if (right && right !== finger) continue;
        if (attack === "together" && shape.fingers.includes(finger)) continue;
        const cost = shape.cost.slice();
        if (bass && finger !== "p") cost[Cost.MissedBass]++;
        if (melody) {
          if (finger !== "i" && finger !== "m") cost[Cost.MelodyOutsideIM]++;
          if (finger !== (accent ? "m" : "i")) cost[Cost.AccentMismatch]++;
        }
        if (attack === "together") {
          for (let k = 0; k < step; k++) {
            const j = active[k];
            if (inverted(notes[j].course, shape.fingers[j]!, course, finger))
              cost[Cost.Inversions]++;
          }
        } else if (step > 0) {
          // Rolls favor a single hand sweep. Broken chords are separate plucks
          // in the supplied order, with ordinary alternation and crossing costs.
          const j = active[step - 1];
          const previous = shape.fingers[j]!;
          if (attack === "roll") {
            if (inverted(notes[j].course, previous, course, finger)) cost[Cost.Inversions]++;
          } else {
            countMotion(cost, notes[j].course, previous, course, finger);
          }
          const thumb = shape.fingers.lastIndexOf("p");
          if (finger === "p" && thumb !== -1)
            cost[Cost.ThumbTravel] += Math.abs(notes[thumb].course - course);
        }
        const candidate = { notes, attack, fingers: shape.fingers.slice(), cost };
        candidate.fingers[i] = finger;
        if (attack === "together") {
          next.push(candidate);
        } else {
          // These are exactly the boundaries consulted by the next attack and
          // rightTransition. Keep only the cheapest interior for each boundary.
          const assigned = candidate.fingers;
          const key = [
            assigned[active[0]],
            finger,
            assigned.indexOf("p"),
            assigned.lastIndexOf("p"),
          ].join("/");
          const other = spread.get(key);
          if (!other || compare(candidate, other) < 0) spread.set(key, candidate);
        }
      }
    }
    shapes = attack === "together" ? next : [...spread.values()];
  }
  return shapes.sort(compare);
}

// Compare the moving upper line of simultaneous chords, or the adjacent
// plucks at the boundary of two explicitly spread figures.
function edge(shape: RightShape, first: boolean): number {
  let result = -1;
  for (let i = 0; i < shape.notes.length; i++) {
    if (!shape.fingers[i]) continue;
    if (shape.attack !== "together") {
      if (first) return i;
      result = i;
    } else {
      if (shape.notes[i].role === "melody") return i;
      if (result === -1 || shape.notes[i].course < shape.notes[result].course) result = i;
    }
  }
  return result;
}

export function rightTransition(prev: RightShape, next: RightShape): number[] {
  const cost = [0, 0, 0, 0, 0, 0, 0];
  const a = edge(prev, false);
  const b = edge(next, true);
  if (a === -1 || b === -1) return cost;
  countMotion(cost, prev.notes[a].course, prev.fingers[a]!, next.notes[b].course, next.fingers[b]!);
  const from = prev.fingers.lastIndexOf("p");
  const to = next.fingers.indexOf("p");
  if (from !== -1 && to !== -1)
    cost[Cost.ThumbTravel] = Math.abs(prev.notes[from].course - next.notes[to].course);
  return cost;
}
