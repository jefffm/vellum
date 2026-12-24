// Run from the Vellum root. Only aggregate results and coefficients leave memory.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { format } from "prettier";
import { createServer } from "vite";
import { Note } from "tonal";

const dump = process.argv[2];
if (!dump) throw Error("Usage: node scripts/weiss/train.mjs /path/to/ecolm-II-complete.sql");
function python(file, args = [], input) {
  return JSON.parse(
    execFileSync("python3", ["-B", "scripts/weiss/" + file, ...args], {
      input,
      encoding: "utf8",
    })
  );
}
const pieces = python("extract.py", [dump]);
const vite = await createServer({
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: "custom",
  logLevel: "error",
});
const { InstrumentModel } = await vite.ssrLoadModule("/src/lib/instrument-model.ts");
const { loadBrowserProfile } = await vite.ssrLoadModule("/src/lib/browser-profiles.ts");
const { planLuteFingering } = await vite.ssrLoadModule("/src/lib/lute-phrase.ts");
const { upperTuning, placement, motion } = await vite.ssrLoadModule("/src/lib/weiss.ts");
await vite.close();

const lute = InstrumentModel.fromProfile(loadBrowserProfile("baroque-lute-13"));
assert.deepEqual(
  upperTuning,
  upperTuning.map((_, i) => Note.midi(lute.soundingPitch(i + 1, 0)))
);
const signature = (notes) =>
  notes
    .map((n) => n.course + "/" + n.fret)
    .sort()
    .join(",");
const pitch = (n) => upperTuning[n.course - 1] + n.fret;
const keys = [...new Set(pieces.map((p) => p.key))].sort();
const groups = Object.fromEntries(keys.map((k) => [k, []]));
const features = Object.keys({ ...placement([{ course: 1, fret: 0 }]).features, ...motion() });
const phrases = [];
let excluded = 0;
let notes = 0;
let attacks = 0;

// Generate alternatives from pitches alone. Sort pitches before search so
// source course order can't leak into either solver. Count each unison once.
function example(pairs) {
  if (!pairs) return;
  const actual = pairs.map(([course, fret]) => ({ course, fret }));
  const pitches = actual
    .map(pitch)
    .sort((a, b) => b - a)
    .map((m) => Note.fromMidi(m));
  const sets = pitches.map((p) =>
    lute.positionsForPitch(p).filter((n) => !lute.isDiapason(n.course))
  );
  const choices = new Map();
  for (const v of lute.voicingsForPositions(sets)) choices.set(signature(v.positions), v);
  const target = signature(actual);
  if (!choices.has(target)) {
    excluded++;
    return;
  }
  notes += actual.length;
  attacks++;
  return { pitches, target, observed: placement(actual), choices: [...choices.values()] };
}

function addPhrase(key, frames) {
  if (!frames.length) return;
  phrases.push({ key, frames });
  for (const [i, frame] of frames.entries()) {
    if (frame.choices.length === 1) continue;
    const vectors = frame.choices.map(({ positions }) => {
      const grip = placement(positions);
      const before = motion(frames[i - 1]?.observed, grip);
      const after = motion(grip, frames[i + 1]?.observed);
      const row = { ...grip.features };
      for (const name of Object.keys(before)) row[name] = before[name] + after[name];
      return features.map((name) => row[name]);
    });
    const chosen = frame.choices.findIndex((v) => signature(v.positions) === frame.target);
    // Move only the trainer's copy of the feature vector, never the solver's candidates.
    vectors.unshift(...vectors.splice(chosen, 1));
    groups[key].push(vectors);
  }
}

for (const piece of pieces) {
  let frames = [];
  for (const pairs of piece.events) {
    const frame = example(pairs);
    if (frame) frames.push(frame);
    else {
      addPhrase(piece.key, frames);
      frames = [];
    }
  }
  addPhrase(piece.key, frames);
}
const models = python("fit.py", [], JSON.stringify(groups));
function weights(key) {
  assert.equal(models[key].length, features.length);
  return Object.fromEntries(features.map((name, i) => [name, models[key][i]]));
}

// Both paths see the same unmarked, unmetered sequence of upper-course
// attacks. Duration is a placeholder for the planner, never a feature.
function predict(frames, model) {
  const events = frames.map(({ pitches }) => {
    const positions = pitches.map((pitch) => ({ input: "pitch", pitch }));
    return positions.length === 1
      ? { type: "note", ...positions[0], duration: "4" }
      : { type: "chord", positions, duration: "4" };
  });
  return planLuteFingering(
    { bars: [{ events }] },
    lute,
    frames.map((f) => f.choices),
    model
  );
}

const folds = keys.map((key) => {
  const result = {
    key,
    pieces: pieces.filter((p) => p.key === key).length,
    ambiguous: groups[key].length,
    first: 0,
    ergonomic: 0,
    weiss: 0,
  };
  const heldOut = weights(key);
  for (const { key: k, frames } of phrases) {
    if (key !== k || !frames.some((f) => f.choices.length > 1)) continue;
    const basic = predict(frames, null);
    const learned = predict(frames, heldOut);
    for (const [i, f] of frames.entries()) {
      if (f.choices.length === 1) continue;
      result.first += Number(signature(f.choices[0].positions) === f.target);
      result.ergonomic += Number(signature(basic[i].notes) === f.target);
      result.weiss += Number(signature(learned[i].notes) === f.target);
    }
  }
  return result;
});
const totals = Object.fromEntries(
  Object.keys(folds[0])
    .filter((k) => k !== "key")
    .map((k) => [k, folds.reduce((s, f) => s + f[k], 0)])
);
const report = {
  notes,
  attacks,
  excluded,
  discarded: pieces.reduce((s, p) => s + p.discarded, 0),
  totals,
  folds,
  sources: pieces.map(({ events, ...source }) => source),
};
console.table([...folds, { key: "All", ...totals }]);
console.log({ notes, attacks, excluded, discarded: report.discarded, weights: weights("all") });
writeFileSync(
  "scripts/weiss/results.json",
  await format(JSON.stringify(report), { parser: "json", printWidth: 100 })
);
writeFileSync(
  "src/lib/weiss-weights.ts",
  await format(
    "// Generated from the CC0 ECOLM II Haslemere settings by scripts/weiss/train.mjs.\nexport const weissWeights = " +
      JSON.stringify(weights("all")),
    { parser: "typescript", printWidth: 100, trailingComma: "es5" }
  )
);
