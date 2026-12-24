// French tablature puts the six fixed courses on the staff. The retunable
// diapasons and individual finger numbers are outside the training labels.
type Position = { course: number; fret: number };
export const upperTuning = [65, 62, 57, 53, 50, 45];

export function placement(notes: Position[], held: number[] = []) {
  const upper = notes.filter((p, i) => p.course <= upperTuning.length && !held.includes(i));
  if (!upper.length) return;
  const pitch = (p: Position) => upperTuning[p.course - 1] + p.fret;
  upper.sort((a, b) => pitch(b) - pitch(a) || a.course - b.course);
  const frets = upper.map((p) => p.fret).filter(Boolean);
  const sum = frets.reduce((s, f) => s + f, 0);
  const courses = upper.map((p) => p.course);
  return {
    top: upper[0].course,
    pitch: pitch(upper[0]),
    center: frets.length ? sum / frets.length : undefined,
    features: {
      open: upper.length - frets.length,
      fret: sum,
      fretSquared: frets.reduce((s, f) => s + f * f, 0),
      stretch: frets.length ? Math.max(...frets) - Math.min(...frets) : 0,
      courseSpan: Math.max(...courses) - Math.min(...courses),
    },
  };
}

export type Placement = ReturnType<typeof placement>;

// Symmetric edge terms let the planner anticipate movement in either direction.
export function motion(a: Placement, b: Placement) {
  const distance = a && b ? Math.abs(a.top - b.top) : 0;
  const interval = a && b ? Math.abs(a.pitch - b.pitch) : 0;
  return {
    travel: a?.center && b?.center ? Math.abs(a.center - b.center) : 0,
    courseChange: distance,
    sameCourse: a && b && !distance ? 1 : 0,
    sameCourseInterval: distance ? 0 : interval,
    contrary: a && b && (a.pitch - b.pitch) * (a.top - b.top) > 0 ? 1 : 0,
  };
}

export type WeissWeights = NonNullable<Placement>["features"] & ReturnType<typeof motion>;

// The fitted coefficients are costs (negative log potentials). Count a grip
// once and each boundary once, irrespective of the number of fingerings.
export function weissCost(w: WeissWeights, before: Placement, current: Placement) {
  if (!current) return 0;
  const f = { ...current.features, ...motion(before, current) };
  let cost = 0;
  for (const k of Object.keys(f) as (keyof WeissWeights)[]) cost += w[k] * f[k];
  return cost;
}
